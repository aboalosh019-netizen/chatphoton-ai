import type { Content, GenerateContentResponse, Tool } from "@google/genai";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MODEL_ID } from "@/config/models";
import { GeminiProvider } from "@/lib/ai/gemini-provider";
import type { GenerateStreamOptions, StreamEvent } from "@/lib/ai/types";
import { parseChatSseStream } from "@/lib/chat/sse";
import {
  CONNECTOR_PROPOSAL_TOOL_NAME,
  CONNECTOR_READ_TOOL_NAMES,
  createConnectorToolSet,
} from "@/lib/connectors/chat-tools";
import { encryptConnectorToken } from "@/lib/connectors/crypto";
import { GitHubConnectorClient } from "@/lib/connectors/github-client";
import { resetRateLimitBucketsForTests } from "@/lib/security/rate-limit";
import { resetMemoryStreamLocksForTests } from "@/lib/security/stream-lock";
import { STUDIO_SYSTEM_INSTRUCTION } from "@/lib/studio/prompt";

import { CLASSIC_PAT, FakeDb, FakeGitHub, TEST_KEY_HEX, USER_A } from "./fakes";

const mockRequireApiAuth = vi.fn();
const mockResolveModelProvider = vi.fn();
const mockVerifyUserAccess = vi.fn();
const mockLoadUserEffectivePlan = vi.fn();
const mockConsumeUserDailyQuota = vi.fn();

vi.mock("@/lib/supabase/auth-guard", () => ({
  requireApiAuth: (...args: unknown[]) => mockRequireApiAuth(...args),
}));
vi.mock("@/lib/ai/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/registry")>();
  return { ...actual, resolveModelProvider: (...args: unknown[]) => mockResolveModelProvider(...args) };
});
vi.mock("@/lib/trialGuard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/trialGuard")>();
  return { ...actual, verifyUserAccess: (...args: unknown[]) => mockVerifyUserAccess(...args) };
});
vi.mock("@/lib/supabase/quotas", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase/quotas")>();
  return {
    ...actual,
    loadUserEffectivePlan: (...args: unknown[]) => mockLoadUserEffectivePlan(...args),
    consumeUserDailyQuota: (...args: unknown[]) => mockConsumeUserDailyQuota(...args),
  };
});

const CONTEXT = { provider: "github", owner: "octo", repo: "demo", branch: "main" } as const;
const CONNECTOR_TABLES = ["user_connectors", "connector_edit_proposals"];
const ALL_CONNECTOR_TOOLS = [...CONNECTOR_READ_TOOL_NAMES, CONNECTOR_PROPOSAL_TOOL_NAME];

/** Chat-route Supabase double that records every table touched. */
function buildChatSupabase(options: { connectorRow?: Record<string, unknown> | null } = {}) {
  const accessed: string[] = [];
  const inserts: { table: string; payload: unknown }[] = [];
  let seq = 0;
  let currentTable = "";
  const chain = (result: unknown) => {
    const q: Record<string, unknown> = {};
    const table = currentTable;
    for (const m of ["select", "eq", "order", "limit", "update", "delete"]) q[m] = () => q;
    q.insert = (payload: unknown) => {
      inserts.push({ table, payload });
      return q;
    };
    q.maybeSingle = async () => result;
    q.single = async () => result;
    q.then = (resolve: (r: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return q;
  };
  const supabase = {
    from(table: string) {
      accessed.push(table);
      currentTable = table;
      if (table === "conversations") return chain({ data: { id: "conv-1", title: "T" }, error: null });
      if (table === "messages") {
        seq += 1;
        return chain({ data: { id: `msg-${seq}` }, error: null });
      }
      if (table === "user_preferences") return chain({ data: null, error: null });
      if (table === "user_connectors") return chain({ data: options.connectorRow ?? null, error: null });
      throw new Error(`Unexpected table ${table}`);
    },
  };
  return { supabase, accessed, inserts };
}

function encryptedRow() {
  const secret = encryptConnectorToken(CLASSIC_PAT, { env: { CONNECTOR_ENCRYPTION_KEY: TEST_KEY_HEX } as never });
  return {
    account_login: "octo-user",
    encrypted_token: secret.encryptedToken,
    token_iv: secret.iv,
    token_auth_tag: secret.authTag,
    key_version: secret.keyVersion,
  };
}

function useProvider(
  supportsScopedTools: boolean,
  options: { modelSupportsScopedTools?: boolean; events?: StreamEvent[] } = {},
) {
  const captured: GenerateStreamOptions[] = [];
  const scripted: StreamEvent[] = options.events ?? [
    { type: "delta", text: "ok" },
    { type: "done", finishReason: "STOP" },
  ];
  mockResolveModelProvider.mockReturnValue({
    ok: true,
    model: {
      id: DEFAULT_MODEL_ID,
      label: "Gemini",
      provider: supportsScopedTools ? "gemini" : "openai-compatible",
      tier: "fast",
      minPlan: "free",
      supportsScopedTools: options.modelSupportsScopedTools ?? supportsScopedTools,
    },
    provider: {
      id: supportsScopedTools ? "gemini" : "openai-compatible",
      supportsScopedTools,
      isConfigured: () => true,
      getMissingEnvKeys: () => [],
      async *generateStream(options: GenerateStreamOptions): AsyncGenerator<StreamEvent> {
        captured.push(options);
        for (const event of scripted) yield event;
      },
    },
  });
  return captured;
}

const chatRequest = (extra: Record<string, unknown>) =>
  new NextRequest("http://localhost:3000/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: DEFAULT_MODEL_ID,
      messages: [{ role: "user", content: "Explain the repo layout" }],
      ...extra,
    }),
  });

async function drain(res: Response) {
  if (!res.body) return;
  for await (const event of parseChatSseStream(res.body)) void event;
}

describe("POST /api/chat connector isolation", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("CONNECTOR_ENCRYPTION_KEY", TEST_KEY_HEX);
    resetRateLimitBucketsForTests();
    resetMemoryStreamLocksForTests();
    for (const m of [mockRequireApiAuth, mockResolveModelProvider, mockVerifyUserAccess, mockLoadUserEffectivePlan, mockConsumeUserDailyQuota]) {
      m.mockReset();
    }
    mockLoadUserEffectivePlan.mockResolvedValue({ plan: "free", proExpiresAt: null, isExpiredPro: false });
    mockVerifyUserAccess.mockResolvedValue({
      allowed: true,
      tier: "free",
      maxTokens: 1024,
      contextWindow: 10,
      maxContextTokens: 4000,
      maxContextChars: 16000,
      maxInputChars: 4000,
      maxImagesPerMessage: 2,
    });
    mockConsumeUserDailyQuota.mockResolvedValue({
      allowed: true,
      used: 1,
      remaining: 9,
      limit: 10,
      usage_date: "2026-12-16",
      reset_at: "2026-12-17T00:00:00.000Z",
      cap_period: "daily",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const authAs = (supabase: unknown) =>
    mockRequireApiAuth.mockResolvedValue({ ok: true, user: { id: USER_A, email: "t@example.com" }, supabase });

  it("unattached normal chat gets zero connector prompt, tools, and DB calls", async () => {
    const { supabase, accessed } = buildChatSupabase();
    authAs(supabase);
    const captured = useProvider(true);
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(chatRequest({}));
    expect(res.status).toBe(200);
    await drain(res);
    expect(captured).toHaveLength(1);
    expect(captured[0]!.scopedTools).toBeUndefined();
    expect(captured[0]!.trustedSystemInstruction).toBeUndefined();
    expect(accessed.some((t) => CONNECTOR_TABLES.includes(t))).toBe(false);
  });

  it("Studio mode ignores connectorContext: zero connector prompt, tools, and DB calls", async () => {
    const { supabase, accessed } = buildChatSupabase({ connectorRow: encryptedRow() });
    authAs(supabase);
    const captured = useProvider(true);
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(chatRequest({ projectMode: true, connectorContext: CONTEXT }));
    expect(res.status).toBe(200);
    await drain(res);
    expect(captured[0]!.scopedTools).toBeUndefined();
    expect(captured[0]!.trustedSystemInstruction).toBe(STUDIO_SYSTEM_INSTRUCTION);
    expect(captured[0]!.trustedSystemInstruction).not.toMatch(/github/i);
    expect(accessed.some((t) => CONNECTOR_TABLES.includes(t))).toBe(false);
  });

  it("attached chat receives only the read + proposal tools and the connector prompt", async () => {
    const { supabase, accessed } = buildChatSupabase({ connectorRow: encryptedRow() });
    authAs(supabase);
    const captured = useProvider(true);
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(chatRequest({ connectorContext: CONTEXT }));
    expect(res.status).toBe(200);
    await drain(res);
    const options = captured[0]!;
    expect(options.scopedTools?.tools.map((t) => t.functionName)).toEqual(ALL_CONNECTOR_TOOLS);
    expect(options.scopedTools?.maxToolSteps).toBe(6);
    expect(options.trustedSystemInstruction).toContain("`octo/demo@main`");
    expect(JSON.stringify(options.trustedSystemInstruction)).not.toContain(CLASSIC_PAT);
    expect(accessed.filter((t) => t === "user_connectors")).toHaveLength(1);
  });

  it("rejects malformed connectorContext and unsupported models before any connector work", async () => {
    const { supabase, accessed } = buildChatSupabase({ connectorRow: encryptedRow() });
    authAs(supabase);
    useProvider(true);
    const { POST } = await import("@/app/api/chat/route");
    const bad = await POST(chatRequest({ connectorContext: { ...CONTEXT, owner: "../evil" } }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("CONNECTOR_CONTEXT_INVALID");
    const smuggled = await POST(chatRequest({ connectorContext: { ...CONTEXT, token: CLASSIC_PAT } }));
    expect(smuggled.status).toBe(400);
    const smuggledBody = await smuggled.json();
    expect(smuggledBody.error).toBe("CONNECTOR_CONTEXT_INVALID");
    expect(JSON.stringify(smuggledBody)).not.toContain(CLASSIC_PAT);

    const captured = useProvider(false);
    const unsupported = await POST(chatRequest({ connectorContext: CONTEXT }));
    expect(unsupported.status).toBe(400);
    expect((await unsupported.json()).error).toBe("CONNECTOR_MODEL_UNSUPPORTED");
    expect(captured).toHaveLength(0);
    expect(accessed.some((t) => CONNECTOR_TABLES.includes(t))).toBe(false);
    expect(mockConsumeUserDailyQuota).not.toHaveBeenCalled();
  });

  it("fails closed (409) without burning quota when GitHub is not connected", async () => {
    const { supabase } = buildChatSupabase({ connectorRow: null });
    authAs(supabase);
    const captured = useProvider(true);
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(chatRequest({ connectorContext: CONTEXT }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("CONNECTOR_NOT_CONNECTED");
    expect(captured).toHaveLength(0);
    expect(mockConsumeUserDailyQuota).not.toHaveBeenCalled();
  });
});

describe("POST /api/chat connector remediation (Stage 2.5)", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("CONNECTOR_ENCRYPTION_KEY", TEST_KEY_HEX);
    resetRateLimitBucketsForTests();
    resetMemoryStreamLocksForTests();
    for (const m of [mockRequireApiAuth, mockResolveModelProvider, mockVerifyUserAccess, mockLoadUserEffectivePlan, mockConsumeUserDailyQuota]) {
      m.mockReset();
    }
    mockLoadUserEffectivePlan.mockResolvedValue({ plan: "free", proExpiresAt: null, isExpiredPro: false });
    mockVerifyUserAccess.mockResolvedValue({
      allowed: true,
      tier: "free",
      maxTokens: 1024,
      contextWindow: 10,
      maxContextTokens: 4000,
      maxContextChars: 16000,
      maxInputChars: 4000,
      maxImagesPerMessage: 2,
    });
    mockConsumeUserDailyQuota.mockResolvedValue({
      allowed: true,
      used: 1,
      remaining: 9,
      limit: 10,
      usage_date: "2026-12-16",
      reset_at: "2026-12-17T00:00:00.000Z",
      cap_period: "daily",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const authAs = (supabase: unknown, userId: string = USER_A) =>
    mockRequireApiAuth.mockResolvedValue({ ok: true, user: { id: userId, email: "t@example.com" }, supabase });

  it("streams tool_result data + errorCode and persists them, never the raw model output", async () => {
    const { supabase, inserts } = buildChatSupabase({ connectorRow: encryptedRow() });
    authAs(supabase);
    const uiPayload = {
      kind: "connector_proposal" as const,
      proposalId: "33333333-3333-4333-8333-333333333333",
      title: "Fix",
      baseBranch: "main",
      targetBranch: "photon-ai/fix-abcdef12",
      files: [{ path: "src/a.ts", action: "update" as const, additions: 1, deletions: 1, sensitive: false }],
    };
    useProvider(true, {
      events: [
        { type: "tool_call", callId: "c1", toolName: "github_propose_edit", args: { title: "Fix" } },
        { type: "tool_result", callId: "c1", toolName: "github_propose_edit", ok: true, summary: "ready", durationMs: 3, data: uiPayload },
        { type: "tool_call", callId: "c2", toolName: "github_read_file", args: { path: "x" } },
        { type: "tool_result", callId: "c2", toolName: "github_read_file", ok: false, summary: "denied", durationMs: 1, errorCode: "CONNECTOR_AUTH_INVALID" },
        { type: "delta", text: "ok" },
        { type: "done", finishReason: "STOP" },
      ],
    });
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(chatRequest({ connectorContext: CONTEXT }));
    expect(res.status).toBe(200);
    const events = [];
    for await (const event of parseChatSseStream(res.body!)) events.push(event);
    const results = events.filter((e) => e.type === "tool_result");
    expect(results).toEqual([
      { type: "tool_result", callId: "c1", toolName: "github_propose_edit", ok: true, summary: "ready", durationMs: 3, data: uiPayload },
      { type: "tool_result", callId: "c2", toolName: "github_read_file", ok: false, summary: "denied", durationMs: 1, errorCode: "CONNECTOR_AUTH_INVALID" },
    ]);
    const assistantInsert = inserts.find(
      (i) => i.table === "messages" && (i.payload as { role?: string }).role === "assistant",
    );
    const invocations = (assistantInsert?.payload as { metadata?: { toolInvocations?: unknown[] } })
      ?.metadata?.toolInvocations;
    expect(invocations).toEqual([
      expect.objectContaining({ callId: "c1", status: "success", data: uiPayload }),
      expect.objectContaining({ callId: "c2", status: "error", errorCode: "CONNECTOR_AUTH_INVALID" }),
    ]);
    expect(JSON.stringify(invocations)).not.toContain('"output"');
  });

  it("returns 401 (never a silent plain-chat fallback) when the connector user is unauthenticated", async () => {
    const { supabase, accessed } = buildChatSupabase({ connectorRow: encryptedRow() });
    authAs(supabase, "   ");
    const captured = useProvider(true);
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(chatRequest({ connectorContext: CONTEXT }));
    expect(res.status).toBe(401);
    expect(captured).toHaveLength(0);
    expect(accessed.some((t) => CONNECTOR_TABLES.includes(t))).toBe(false);
    expect(mockConsumeUserDailyQuota).not.toHaveBeenCalled();
  });

  it("keeps Studio isolated: malformed connectorContext is not a connector error in Studio", async () => {
    const { supabase, accessed } = buildChatSupabase({ connectorRow: encryptedRow() });
    authAs(supabase);
    useProvider(true);
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(chatRequest({ projectMode: true, connectorContext: { ...CONTEXT, owner: "../evil" } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("VALIDATION_ERROR");
    expect(accessed.some((t) => CONNECTOR_TABLES.includes(t))).toBe(false);
  });

  it("gates connector tools on the model's supportsScopedTools capability", async () => {
    const { supabase, accessed } = buildChatSupabase({ connectorRow: encryptedRow() });
    authAs(supabase);
    const captured = useProvider(true, { modelSupportsScopedTools: false });
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(chatRequest({ connectorContext: CONTEXT }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("CONNECTOR_MODEL_UNSUPPORTED");
    expect(captured).toHaveLength(0);
    expect(accessed.some((t) => CONNECTOR_TABLES.includes(t))).toBe(false);
  });

  it("rate-limits connector chat turns separately without touching unattached chats", async () => {
    const { supabase } = buildChatSupabase({ connectorRow: encryptedRow() });
    authAs(supabase);
    useProvider(true);
    const { POST } = await import("@/app/api/chat/route");
    const { CONNECTOR_CHAT_RATE_LIMIT } = await import("@/lib/connectors/chat-tools");
    for (let i = 0; i < CONNECTOR_CHAT_RATE_LIMIT.limit; i += 1) {
      const ok = await POST(chatRequest({ connectorContext: CONTEXT }));
      expect(ok.status).toBe(200);
      await drain(ok);
    }
    const limited = await POST(chatRequest({ connectorContext: CONTEXT }));
    expect(limited.status).toBe(429);
    expect((await limited.json()).error).toBe("CONNECTOR_RATE_LIMITED");
    expect(limited.headers.get("Retry-After")).toMatch(/^\d+$/);
    const plain = await POST(chatRequest({}));
    expect(plain.status).toBe(200);
    await drain(plain);
  });
});

describe("GeminiProvider scoped tools", () => {
  type Captured = { contents: Content[]; tools?: Tool[]; systemInstruction?: string };

  function scriptedGemini(calls: { name: string; args: Record<string, unknown> }[]) {
    const requests: Captured[] = [];
    let round = 0;
    const provider = new GeminiProvider({
      apiKey: "test-key",
      clientFactory: () => ({
        models: {
          async generateContentStream(params) {
            requests.push({
              contents: structuredClone(params.contents),
              tools: params.config?.tools,
              systemInstruction: params.config?.systemInstruction,
            });
            const call = calls[round];
            round += 1;
            async function* gen(): AsyncGenerator<GenerateContentResponse> {
              yield (call
                ? { candidates: [{ finishReason: "STOP", content: { parts: [{ functionCall: { name: call.name, args: call.args } }] } }] }
                : { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "done" }] } }] }) as unknown as GenerateContentResponse;
            }
            return gen();
          },
        },
      }),
    });
    return { provider, requests };
  }

  const declaredNames = (tools?: Tool[]) =>
    (tools ?? []).flatMap((t) => (t.functionDeclarations ?? []).map((d) => d.name));

  async function collect(stream: AsyncIterable<StreamEvent>) {
    const events: StreamEvent[] = [];
    for await (const e of stream) events.push(e);
    return events;
  }

  it("declares zero GitHub tools and no connector prompt for unattached chats", async () => {
    const { provider, requests } = scriptedGemini([]);
    await collect(provider.generateStream({ model: DEFAULT_MODEL_ID, messages: [{ role: "user", content: "hi" }] }));
    expect(requests[0]!.tools).toBeUndefined();
    expect(requests[0]!.systemInstruction).not.toMatch(/github/i);
  });

  it("declares only connector tools, refuses undeclared write tools, and blocks repo switching", async () => {
    const gh = new FakeGitHub();
    const db = new FakeDb();
    const toolSet = createConnectorToolSet({
      context: CONTEXT,
      userId: USER_A,
      supabase: db.client(),
      client: new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
      accessToken: CLASSIC_PAT,
      env: { CONNECTOR_ENCRYPTION_KEY: TEST_KEY_HEX } as never,
    });
    const { provider, requests } = scriptedGemini([
      { name: "github_create_pull_request", args: { owner: "octo", repo: "demo" } },
      { name: "github_read_file", args: { path: "README.md", owner: "evil", repo: "secrets" } },
      { name: "github_read_file", args: { path: "README.md" } },
    ]);
    const events = await collect(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "read it" }],
        scopedTools: toolSet,
      }),
    );
    expect(declaredNames(requests[0]!.tools)).toEqual(ALL_CONNECTOR_TOOLS);
    // Built-in tool guidance is not injected just because connector tools exist.
    expect(requests[0]!.systemInstruction).not.toContain("evaluate_math");
    const results = events.filter((e) => e.type === "tool_result") as Extract<StreamEvent, { type: "tool_result" }>[];
    expect(results.map((r) => r.ok)).toEqual([false, false, true]);
    expect(gh.calls.map((c) => c.path)).toEqual(["/repos/octo/demo/contents/README.md"]);
    expect(gh.writeCalls()).toHaveLength(0);
    expect(JSON.stringify(events)).not.toContain(CLASSIC_PAT);
    expect(JSON.stringify(requests)).not.toContain(CLASSIC_PAT);
  });

  it("forwards uiPayload as tool_result.data and errorCode, while the model only gets output", async () => {
    const gh = new FakeGitHub();
    const db = new FakeDb();
    const toolSet = createConnectorToolSet({
      context: CONTEXT,
      userId: USER_A,
      supabase: db.client(),
      client: new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
      accessToken: CLASSIC_PAT,
      env: { CONNECTOR_ENCRYPTION_KEY: TEST_KEY_HEX } as never,
      now: () => db.nowMs,
    });
    const { provider, requests } = scriptedGemini([
      {
        name: "github_propose_edit",
        args: { title: "Bump a", files: [{ path: "src/app.ts", action: "update", content: "export const a = 2;\nexport const b = 2;\n" }] },
      },
      { name: "github_read_file", args: { path: ".env" } },
    ]);
    const events = await collect(
      provider.generateStream({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "edit" }],
        scopedTools: toolSet,
      }),
    );
    const results = events.filter((e) => e.type === "tool_result") as Extract<StreamEvent, { type: "tool_result" }>[];
    expect(results[0]!.ok).toBe(true);
    expect(results[0]!.data).toMatchObject({
      kind: "connector_proposal",
      title: "Bump a",
      baseBranch: "main",
      files: [{ path: "src/app.ts", action: "update", additions: 1, deletions: 1, sensitive: false }],
    });
    expect(results[0]!.data!.proposalId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(results[0])).not.toContain("export const a = 2");
    expect(results[1]).toMatchObject({ ok: false, errorCode: "CONNECTOR_VALIDATION_ERROR" });
    expect(results[1]!.data).toBeUndefined();

    // Model-facing function responses carry `output` only (no UI payload).
    const fnResponses = requests[1]!.contents
      .flatMap((c) => c.parts ?? [])
      .filter((p) => p.functionResponse)
      .map((p) => p.functionResponse!.response as Record<string, unknown>);
    expect(fnResponses[0]).toMatchObject({ proposalId: results[0]!.data!.proposalId });
    expect(JSON.stringify(fnResponses)).not.toContain("connector_proposal");
    expect(JSON.stringify(fnResponses)).not.toContain("additions");
    expect(gh.calls.some((c) => c.path.includes(".env"))).toBe(false);
  });
});
