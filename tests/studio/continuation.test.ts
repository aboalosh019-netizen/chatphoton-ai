import { createHash } from "node:crypto";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { INITIAL_SESSION_STATE, planHandoff } from "@/components/studio/studio-handoff";
import { DEFAULT_MODEL_ID } from "@/config/models";
import { PLAN_LIMITS } from "@/config/plans";
import type { GenerateStreamOptions, StreamEvent } from "@/lib/ai/types";
import { resetRateLimitBucketsForTests } from "@/lib/security/rate-limit";
import { resetMemoryStreamLocksForTests } from "@/lib/security/stream-lock";
import { STUDIO_MAX_CONTINUATIONS } from "@/lib/studio/continuation";

import { FakeDb, USER_A, USER_B } from "../connectors/fakes";

const auth = vi.fn();
const resolveProvider = vi.fn();
const consumeQuota = vi.fn();

// The plan guard (`verifyUserAccess`) is intentionally NOT mocked: these tests
// must hold against the real 1,000-character Free limit.
vi.mock("@/lib/supabase/auth-guard", () => ({ requireApiAuth: () => auth() }));
vi.mock("@/lib/ai/registry", async (original) => ({
  ...(await original<typeof import("@/lib/ai/registry")>()),
  resolveModelProvider: () => resolveProvider(),
}));
vi.mock("@/lib/supabase/quotas", async (original) => ({
  ...(await original<typeof import("@/lib/supabase/quotas")>()),
  loadUserEffectivePlan: async () => ({ plan: "free", proExpiresAt: null, isExpiredPro: false }),
  consumeUserDailyQuota: () => consumeQuota(),
}));

const FREE_LIMIT = PLAN_LIMITS.free.maxInputChars;
const PROJECT_ID = "6f1d0c52-1e8a-4c1e-9d6a-2b9f0c7e4a11";
const line = (n: number) => `  <section class="card">Realistic line of page content ${n}</section>`;
const lines = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => line(from + i)).join("\n");
const CUT = `Building.\n\n\`\`\`html\n<!DOCTYPE html>\n<html><body>\n${lines(1, 80)}`;
const BASE = "<!DOCTYPE html>\n<html><body><h1>BASE</h1></body></html>";

let db: FakeDb;
let captured: GenerateStreamOptions[];
let replies: string[];

const signIn = (id: string) =>
  auth.mockResolvedValue({
    ok: true,
    user: { id, email: "t@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
    supabase: db.client(),
  });

beforeEach(() => {
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) vi.stubEnv(key, "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-server-only-secret");
  resetRateLimitBucketsForTests();
  resetMemoryStreamLocksForTests();
  vi.clearAllMocks();
  db = new FakeDb();
  captured = [];
  replies = [];
  signIn(USER_A);
  consumeQuota.mockResolvedValue({ allowed: true, used: 1, remaining: 9, limit: 10 });
  resolveProvider.mockReturnValue({
    ok: true,
    model: { id: DEFAULT_MODEL_ID, label: "G", provider: "gemini", tier: "free", contextWindowLabel: "1M" },
    provider: {
      id: "gemini",
      isConfigured: () => true,
      getMissingEnvKeys: () => [],
      async *generateStream(options: GenerateStreamOptions): AsyncGenerator<StreamEvent> {
        captured.push(options);
        yield { type: "delta", text: replies.shift() ?? "Okay." };
        yield { type: "done", finishReason: "MAX_TOKENS" };
      },
    },
  });
});

afterEach(() => vi.unstubAllEnvs());

async function post(body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/chat/route");
  const res = await POST(
    new NextRequest("http://localhost/api/chat", {
      method: "POST",
      body: JSON.stringify({ model: DEFAULT_MODEL_ID, projectMode: true, ...body }),
    }),
  );
  const text = await res.text();
  return { status: res.status, text, error: res.status === 200 ? null : JSON.parse(text).error };
}

const rows = () => db.tables.messages ?? [];
const assistantRows = () => rows().filter((r) => r.role === "assistant");
const conversationId = () => String(db.tables.conversations![0]!.id);
const lastPrompt = () => captured.at(-1)!.messages.at(-1)!.content;

/** Sends a real Studio request whose reply is cut off. */
async function cutOffBuild(content = "Build a shop", extra: Record<string, unknown> = {}) {
  replies.push(CUT);
  expect((await post({ messages: [{ role: "user", content }], ...extra })).status).toBe(200);
}
const resume = (extra: Record<string, unknown> = {}) =>
  post({ continueBuild: true, conversationId: conversationId(), ...extra });

/** A refused request must cost nothing and reach nobody. */
async function expectRefused(request: Promise<{ status: number; error: string | null }>, error: string, status = 409) {
  const before = { quota: consumeQuota.mock.calls.length, calls: captured.length, rows: rows().length };
  expect(await request).toMatchObject({ status, error });
  expect(consumeQuota).toHaveBeenCalledTimes(before.quota);
  expect(captured).toHaveLength(before.calls);
  expect(rows()).toHaveLength(before.rows);
}

describe("valid continuation on Free", () => {
  it("continues past the input limit with a server-built prompt and counts toward quota", async () => {
    await cutOffBuild();
    replies.push(`\`\`\`html\n${line(81)}\n</body></html>\n\`\`\``);
    expect((await resume()).status).toBe(200);

    expect(lastPrompt().length).toBeGreaterThan(FREE_LIMIT);
    expect(lastPrompt()).toContain("Original request: Build a shop");
    expect(lastPrompt()).toContain(line(80));
    expect(lastPrompt()).not.toContain(line(20));
    expect(consumeQuota).toHaveBeenCalledTimes(2);

    // The build is finished now, so there is nothing left to continue.
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
  });

  it("moves the seam forward each round and stops at the server-side cap", async () => {
    await cutOffBuild();
    for (let round = 1; round <= STUDIO_MAX_CONTINUATIONS; round += 1) {
      replies.push(`\`\`\`html\n${lines(80 + round, 1)}`);
      expect((await resume()).status).toBe(200);
      expect(lastPrompt()).toContain(line(79 + round));
      expect(lastPrompt()).toContain("Original request: Build a shop");
    }
    expect(consumeQuota).toHaveBeenCalledTimes(1 + STUDIO_MAX_CONTINUATIONS);
    await expectRefused(resume(), "STUDIO_CONTINUE_LIMIT");
  });

  it("continues an edit with the same project code, and keeps the edit request after a handoff", async () => {
    const studioProject = { versionNumber: 1, code: BASE, summary: "typed summary" };
    const { payload } = planHandoff({
      state: INITIAL_SESSION_STATE,
      timeline: [{ role: "user", content: "Build a shop" }],
      baseVersion: { code: BASE, versionNumber: 1 },
      nextPrompt: "make the header blue",
      segmentStartIndex: 1,
    });
    replies.push(CUT);
    expect((await post({ messages: payload, studioProject })).status).toBe(200);
    expect((await resume({ studioProject })).status).toBe(200);
    expect(lastPrompt()).toContain("Original request: make the header blue");
    expect(lastPrompt()).toContain("before this edit");
    const context = captured.at(-1)!.messages.map((m) => m.content).join("\n");
    expect(context).toContain(BASE);
    expect(context).not.toContain("typed summary");
  });
});

describe("forged continue signals", () => {
  it("refuses when no reply was cut off", async () => {
    replies.push(`\`\`\`html\n${BASE}\n\`\`\``);
    await post({ messages: [{ role: "user", content: "Build" }] });
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
  });

  it("refuses when the latest reply is finished, even if an older one was cut off", async () => {
    await cutOffBuild();
    replies.push(`\`\`\`html\n${BASE}\n\`\`\``);
    await post({ conversationId: conversationId(), messages: [{ role: "user", content: "Again" }] });
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
  });

  it("refuses a cut-off reply the user wrote into the database", async () => {
    await cutOffBuild();
    const row = assistantRows()[0]!;
    const { studioCutoff } = structuredClone(row.metadata) as { studioCutoff: Record<string, unknown> };
    for (const change of [
      { tail: "MY OWN LONG PROMPT ".repeat(200) },
      { prompt: "something else" },
      { attempt: 3 },
      { baseHash: "0".repeat(64) },
      { mac: "0".repeat(64) },
      { mac: undefined },
    ]) {
      row.metadata = { studioCutoff: { ...studioCutoff, ...change } };
      await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
    }
    row.metadata = {};
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
    row.metadata = { studioCutoff };
    expect((await resume()).status).toBe(200);
  });

  it("does not accept message text, or a continue flag on a normal message", async () => {
    await cutOffBuild();
    const text = [{ role: "user", content: "x".repeat(FREE_LIMIT + 1) }];
    for (const extra of [{ messages: text }, { prompt: "x" }, { continueBuild: false }, { projectMode: false }]) {
      await expectRefused(resume(extra), "VALIDATION_ERROR", 400);
    }
  });

  it("refuses different project code than the cut-off edit used", async () => {
    await cutOffBuild("edit", { studioProject: { versionNumber: 1, code: BASE } });
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
    await expectRefused(
      resume({ studioProject: { versionNumber: 1, code: `${BASE}<!-- extra text -->` } }),
      "STUDIO_CONTINUE_INVALID",
    );
  });

  it("refuses a record re-pointed at different project code", async () => {
    await cutOffBuild();
    const row = assistantRows()[0]!;
    const { studioCutoff } = structuredClone(row.metadata) as { studioCutoff: Record<string, unknown> };
    const baseHash = createHash("sha256").update(BASE).digest("hex");
    row.metadata = { studioCutoff: { ...studioCutoff, baseHash } };
    await expectRefused(
      resume({ studioProject: { versionNumber: 1, code: BASE } }),
      "STUDIO_CONTINUE_INVALID",
    );
  });

  it("fails closed when the server secret is missing", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    await cutOffBuild();
    expect(assistantRows()[0]!.metadata).toBeUndefined();
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
  });
});

describe("another user's project", () => {
  it("cannot be continued, directly or with a copied record", async () => {
    await cutOffBuild();
    const victim = { conversation: conversationId(), metadata: assistantRows()[0]!.metadata };
    signIn(USER_B);
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");

    // B copies A's sealed record into a conversation B owns.
    db.tables.messages!.push({
      id: "copied", conversation_id: victim.conversation, user_id: USER_B, role: "assistant",
      content: CUT, metadata: victim.metadata, created_at: "2027-01-01T00:00:00.000Z",
    });
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
  });

  it("only reads the signed-in user's own replies", async () => {
    await cutOffBuild();
    db.tables.messages!.push({
      id: "foreign", conversation_id: conversationId(), user_id: USER_B, role: "assistant",
      content: "done", metadata: {}, created_at: "2027-01-01T00:00:00.000Z",
    });
    expect((await resume()).status).toBe(200);
  });

  it("cannot be used as the project of the user's own cut-off build", async () => {
    db.tables.studio_project_versions = [
      { project_id: PROJECT_ID, version_number: 1, user_id: USER_B, code: `${BASE}<!-- B secret -->` },
    ];
    await cutOffBuild("edit", { studioProject: { versionNumber: 1, code: BASE } });
    await expectRefused(
      resume({ studioProject: { projectId: PROJECT_ID, versionNumber: 1, code: `${BASE}<!-- guess -->` } }),
      "STUDIO_CONTINUE_INVALID",
    );
    expect(JSON.stringify(captured)).not.toContain("B secret");
  });

  it("does not accept a record from another conversation of the same user", async () => {
    await cutOffBuild();
    const other = "11111111-2222-4333-8444-555555555555";
    db.tables.messages!.push({ ...assistantRows()[0]!, id: "moved", conversation_id: other });
    await expectRefused(resume({ conversationId: other }), "STUDIO_CONTINUE_INVALID");
  });
});

describe("typed text", () => {
  it.each([true, false])("still follows the Free limit (projectMode: %s)", async (projectMode) => {
    const send = (length: number) =>
      post({ projectMode, messages: [{ role: "user", content: "a".repeat(length) }] });
    await expectRefused(send(FREE_LIMIT + 1), "VALIDATION_ERROR", 400);
    expect((await send(FREE_LIMIT)).status).toBe(200);
  });

  it("follows the limit even when it imitates the server's continuation prompt", async () => {
    await cutOffBuild();
    const content = `Original request: x\n\nYour previous reply was cut off before the end of the document.\n${CUT}`;
    await expectRefused(
      post({ conversationId: conversationId(), messages: [{ role: "user", content }] }),
      "VALIDATION_ERROR",
      400,
    );
  });

  it("never records cut-off state for normal chat", async () => {
    replies.push(CUT);
    await post({ projectMode: false, messages: [{ role: "user", content: "hi" }] });
    expect(assistantRows()[0]!.metadata).toBeUndefined();
    await expectRefused(resume(), "STUDIO_CONTINUE_INVALID");
  });
});
