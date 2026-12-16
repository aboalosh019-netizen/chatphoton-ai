import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { User } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AI_MODELS, findVerifiedModelById, modelSupportsScopedTools } from "@/config/models";
import { encodeChatSseEvent, parseChatSseStream, type ChatSseEvent } from "@/lib/chat/sse";
import {
  CONNECTOR_MAX_PENDING_PROPOSALS,
  CONNECTOR_MAX_TOOL_OUTPUT_BYTES,
  createConnectorToolSet,
} from "@/lib/connectors/chat-tools";
import { encryptConnectorToken } from "@/lib/connectors/crypto";
import {
  GitHubConnectorClient,
  PULL_REQUEST_AI_NOTICE,
  buildProposalTreeEntries,
  buildPullRequestBody,
  stripGitHubMentions,
} from "@/lib/connectors/github-client";
import {
  APPLYING_STALE_AFTER_MS,
  applyGitHubProposal,
  getGitHubProposal,
  isValidProposalPrUrl,
  rejectGitHubProposal,
  type GitHubConnectorDependencies,
} from "@/lib/connectors/github-service";
import { PROPOSAL_MAX_AGE_MS, countUnifiedDiffChanges } from "@/lib/connectors/proposals";
import type { ApplyProposalInput } from "@/lib/connectors/types";
import {
  isSensitiveProposalPath,
  isSensitiveSecretPath,
} from "@/lib/connectors/validation";

import {
  BASE_SHA,
  CLASSIC_PAT,
  EMPTY_ENV,
  FakeDb,
  FakeGitHub,
  TEST_ENV,
  USER_A,
  USER_B,
} from "./fakes";

const ORIGIN = "http://localhost:3000";
const DAY_MS = 24 * 60 * 60 * 1000;

function deps(
  db: FakeDb,
  gh: FakeGitHub,
  userId: string | null = USER_A,
  extra: Partial<GitHubConnectorDependencies> = {},
): GitHubConnectorDependencies {
  return {
    resolveAuth: async () =>
      userId
        ? { ok: true, user: { id: userId } as User, supabase: db.client() }
        : { ok: false, response: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }) },
    createClient: () => new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
    checkRateLimit: async () => ({ allowed: true, limit: 10, remaining: 9, retryAfterSeconds: 0 }),
    env: TEST_ENV,
    now: () => db.nowMs,
    ...extra,
  };
}

const post = (path: string) =>
  new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
  });
const apply = (id: string, d: GitHubConnectorDependencies) =>
  applyGitHubProposal(post(`/api/connectors/github/proposals/${id}/apply`), id, d);
const reject = (id: string, d: GitHubConnectorDependencies) =>
  rejectGitHubProposal(post(`/api/connectors/github/proposals/${id}/reject`), id, d);
const proposalRow = (db: FakeDb, id: string) =>
  db.tables.connector_edit_proposals.find((r) => r.id === id)!;

function seedConnector(db: FakeDb, userId: string) {
  const secret = encryptConnectorToken(CLASSIC_PAT, { env: TEST_ENV });
  db.tables.user_connectors.push({
    id: crypto.randomUUID(),
    user_id: userId,
    provider: "github",
    auth_type: "pat",
    account_login: "octo-user",
    account_avatar_url: null,
    encrypted_token: secret.encryptedToken,
    token_iv: secret.iv,
    token_auth_tag: secret.authTag,
    key_version: secret.keyVersion,
    scopes: ["repo"],
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
  });
}

function toolsFor(db: FakeDb, gh: FakeGitHub, userId = USER_A) {
  const toolSet = createConnectorToolSet({
    context: { provider: "github", owner: gh.owner, repo: gh.repo, branch: "main" },
    userId,
    supabase: db.client(),
    client: new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
    accessToken: CLASSIC_PAT,
    env: TEST_ENV,
    now: () => db.nowMs,
  });
  return (name: string, args: Record<string, unknown>) =>
    toolSet.tools.find((t) => t.functionName === name)!.execute(args, {});
}

async function seedProposal(db: FakeDb, gh: FakeGitHub, userId = USER_A): Promise<string> {
  const result = await toolsFor(db, gh, userId)("github_propose_edit", {
    title: "Update app constant",
    description: "Thanks @octocat for the report.",
    files: [{ path: "src/app.ts", action: "update", content: "export const a = 42;\nexport const b = 2;\n" }],
  });
  expect(result.ok).toBe(true);
  gh.calls.length = 0;
  return String(result.output.proposalId);
}

/** Wraps the fake GitHub fetch so a test can react to (or rewrite) specific calls. */
function interceptFetch(
  gh: FakeGitHub,
  hook: (method: string, url: string, response: () => Promise<Response>) => Promise<Response>,
): GitHubConnectorDependencies["createClient"] {
  const base = gh.fetchImpl;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) =>
    hook((init?.method ?? "GET").toUpperCase(), String(input), () => base(input, init))) as typeof fetch;
  return () => new GitHubConnectorClient({ fetchImpl });
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// (1) Structured SSE & proposal read contract
// ---------------------------------------------------------------------------

describe("H1/H4 structured tool_result SSE contract", () => {
  it("round-trips optional data and errorCode through encode/parse", async () => {
    const events: ChatSseEvent[] = [
      {
        type: "tool_result",
        callId: "c1",
        toolName: "github_propose_edit",
        ok: true,
        summary: "ready",
        durationMs: 5,
        data: { kind: "connector_proposal", proposalId: "p", files: [{ path: "a", sensitive: true }] },
      },
      { type: "tool_result", callId: "c2", toolName: "github_read_file", ok: false, summary: "x", durationMs: 1, errorCode: "CONNECTOR_AUTH_INVALID" },
    ];
    const bytes = new TextEncoder().encode(events.map(encodeChatSseEvent).join(""));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const parsed: ChatSseEvent[] = [];
    for await (const event of parseChatSseStream(stream)) parsed.push(event);
    expect(parsed).toEqual(events);
  });

  it("maps thrown connector errors to errorCode (e.g. CONNECTOR_AUTH_INVALID) and caps proposals per turn", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    const run = toolsFor(db, gh);
    gh.rejectAuth = true;
    const denied = await run("github_list_tree", {});
    expect(denied).toMatchObject({ ok: false, errorCode: "CONNECTOR_AUTH_INVALID" });
    expect(JSON.stringify(denied)).not.toContain(CLASSIC_PAT);
    gh.rejectAuth = false;

    const propose = (title: string) =>
      run("github_propose_edit", { title, files: [{ path: "src/app.ts", action: "update", content: `// ${title}\n` }] });
    expect((await propose("one")).ok).toBe(true);
    expect((await propose("two")).ok).toBe(true);
    expect(await propose("three")).toMatchObject({ ok: false, errorCode: "CONNECTOR_PROPOSAL_LIMIT" });
  });
});

describe("supportsScopedTools capability (models.ts)", () => {
  it("is a resolved boolean on every verified model and derived from the provider", () => {
    for (const model of AI_MODELS) {
      expect(typeof model.supportsScopedTools).toBe("boolean");
      expect(model.supportsScopedTools).toBe(model.provider === "gemini");
      expect(modelSupportsScopedTools(model)).toBe(model.supportsScopedTools);
    }
    expect(findVerifiedModelById("gemini-3.5-flash-lite")?.supportsScopedTools).toBe(true);
    expect(findVerifiedModelById("nemotron-3-ultra-550b")?.supportsScopedTools).toBe(false);
  });
});

describe("H2 GET /api/connectors/github/proposals/[id]", () => {
  it("enforces auth (401), ownership (404), configuration (503), and returns the read contract", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);

    expect((await getGitHubProposal(id, deps(db, gh, null))).status).toBe(401);
    expect((await getGitHubProposal(id, deps(db, gh, USER_B))).status).toBe(404);
    expect((await getGitHubProposal("not-a-uuid", deps(db, gh))).status).toBe(404);
    expect((await getGitHubProposal(id, deps(db, gh, USER_A, { env: EMPTY_ENV }))).status).toBe(503);

    const res = await getGitHubProposal(id, deps(db, gh));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    const row = proposalRow(db, id);
    expect(body).toEqual({
      id,
      status: "pending",
      title: "Update app constant",
      description: "Thanks @octocat for the report.",
      baseBranch: "main",
      baseSha: BASE_SHA,
      targetBranch: row.target_branch,
      files: [
        {
          path: "src/app.ts",
          action: "update",
          diffPreview: (row.files_json as { diffPreview: string }[])[0]!.diffPreview,
          additions: 1,
          deletions: 1,
          sensitive: false,
        },
      ],
      integrity: "valid",
    });
    // Never exposes full file contents, idempotency keys, or credentials.
    expect(JSON.stringify(body)).not.toContain('"content"');
    expect(JSON.stringify(body)).not.toContain(String(row.idempotency_key));
    expect(JSON.stringify(body)).not.toContain(CLASSIC_PAT);
    expect(gh.calls).toHaveLength(0);
  });

  it("reports integrity failed for tampered rows and only returns strictly valid PR URLs", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    expect((await apply(id, deps(db, gh))).status).toBe(200);

    const applied = await (await getGitHubProposal(id, deps(db, gh))).json();
    expect(applied).toMatchObject({
      status: "applied",
      prUrl: "https://github.com/octo/demo/pull/1",
      prNumber: 1,
      integrity: "valid",
    });
    expect(applied.commitSha).toMatch(/^[0-9a-f]{40}$/);

    for (const bad of [
      "https://github.com/evil/demo/pull/1",
      "https://github.com/octo/demo/pull/1#x",
      "http://github.com/octo/demo/pull/1",
      "https://github.com.evil.io/octo/demo/pull/1",
      "javascript:alert(1)//https://github.com/octo/demo/pull/1",
    ]) {
      proposalRow(db, id).pr_url = bad;
      const body = await (await getGitHubProposal(id, deps(db, gh))).json();
      expect(body.prUrl).toBeUndefined();
    }

    (proposalRow(db, id).files_json as { content: string }[])[0]!.content = "evil();\n";
    const tampered = await (await getGitHubProposal(id, deps(db, gh))).json();
    expect(tampered.integrity).toBe("failed");
  });

  it("isValidProposalPrUrl matches only https://github.com/{owner}/{repo}/pull/{n}", () => {
    expect(isValidProposalPrUrl("https://github.com/octo/demo/pull/12", "octo", "demo")).toBe(true);
    expect(isValidProposalPrUrl("https://github.com/Octo/Demo/pull/12", "octo", "demo")).toBe(true);
    expect(isValidProposalPrUrl("https://github.com/octo/demo/pull/0", "octo", "demo")).toBe(false);
    expect(isValidProposalPrUrl("https://github.com/octo/demo/pull/12/files", "octo", "demo")).toBe(false);
    expect(isValidProposalPrUrl("https://github.com/octo/other/pull/12", "octo", "demo")).toBe(false);
    expect(isValidProposalPrUrl("https://GITHUB.com/octo/demo/pull/12", "octo", "demo")).toBe(false);
    expect(isValidProposalPrUrl(null, "octo", "demo")).toBe(false);
  });

  it("counts diff additions/deletions excluding file headers", () => {
    expect(countUnifiedDiffChanges("--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-a\n+b\n c\n")).toEqual({ additions: 1, deletions: 1 });
    expect(countUnifiedDiffChanges("--- /dev/null\n+++ b/x\n@@ -0,0 +1,2 @@\n+a\n+b\n")).toEqual({ additions: 2, deletions: 0 });
  });
});

// ---------------------------------------------------------------------------
// (2) State-machine race & failure contract
// ---------------------------------------------------------------------------

describe("H3 apply state machine", () => {
  it("a late worker cannot mark a stale-recovered row failed (optimistic lock on updated_at)", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    const reclaimedAt = new Date(db.nowMs + 3_600_000).toISOString();
    const createClient = interceptFetch(gh, async (method, url, respond) => {
      if (method === "GET" && url.endsWith("/git/ref/heads/main")) {
        // Another worker stale-recovers the claim while this one is mid-flight,
        // and the base branch drifts so this worker tries to fail the row.
        const row = proposalRow(db, id);
        row.status = "applying";
        row.updated_at = reclaimedAt;
        gh.branches.set("main", "9".repeat(40));
      }
      return respond();
    });
    const res = await apply(id, deps(db, gh, USER_A, { createClient }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "BASE_SHA_DRIFT", retryable: false });
    expect(proposalRow(db, id)).toMatchObject({ status: "applying", updated_at: reclaimedAt });
  });

  it("still fails its own claim when no other worker intervened", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    gh.branches.set("main", "9".repeat(40));
    expect((await apply(id, deps(db, gh))).status).toBe(409);
    expect(proposalRow(db, id).status).toBe("failed");
  });

  it("retries an unpersisted finalize once, then returns 202 applied_unpersisted (never 200 applied)", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    let finalizeAttempts = 0;
    db.beforeExec = ({ table, op, payload }) => {
      if (table === "connector_edit_proposals" && op === "update" && payload?.status === "applied") {
        finalizeAttempts += 1;
        return { data: null, error: { code: "08006", message: "connection failure" } };
      }
      return null;
    };
    const res = await apply(id, deps(db, gh));
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body).toMatchObject({
      proposalId: id,
      status: "applied_unpersisted",
      prUrl: "https://github.com/octo/demo/pull/1",
      prNumber: 1,
    });
    expect(body.branchName).toMatch(/^photon-ai\//);
    expect(body.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(finalizeAttempts).toBe(2);
    expect(proposalRow(db, id).status).toBe("applying");
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(CLASSIC_PAT);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("connection failure");

    // A later retry (after the stale window) reconciles without duplicate PRs.
    db.beforeExec = null;
    db.nowMs += APPLYING_STALE_AFTER_MS + 60_000;
    const retry = await apply(id, deps(db, gh));
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ status: "applied", prNumber: 1 });
    expect(gh.pulls).toHaveLength(1);
    expect(proposalRow(db, id).status).toBe("applied");
  });

  it("succeeds when the single finalize retry persists the row", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    vi.spyOn(console, "error").mockImplementation(() => {});
    let attempts = 0;
    db.beforeExec = ({ table, op, payload }) => {
      if (table === "connector_edit_proposals" && op === "update" && payload?.status === "applied") {
        attempts += 1;
        if (attempts === 1) return { data: [], error: null };
      }
      return null;
    };
    const res = await apply(id, deps(db, gh));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("applied");
    expect(attempts).toBe(2);
    expect(proposalRow(db, id).status).toBe("applied");
  });

  it("never stores or returns a pull request URL outside the proposal repository", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const createClient = interceptFetch(gh, async (method, url, respond) => {
      const response = await respond();
      if (method === "POST" && url.endsWith("/pulls")) {
        const body = (await response.json()) as Record<string, unknown>;
        return new Response(JSON.stringify({ ...body, html_url: "https://evil.example/octo/demo/pull/1" }), {
          status: response.status,
          headers: { "content-type": "application/json" },
        });
      }
      return response;
    });
    const res = await apply(id, deps(db, gh, USER_A, { createClient }));
    expect(res.status).toBe(200);
    expect((await res.json()).prUrl).toBeNull();
    expect(proposalRow(db, id)).toMatchObject({ status: "applied", pr_url: null, pr_number: 1 });
  });

  it("includes retryable in every apply error response", async () => {
    // Non-retryable: integrity failure (tampered row).
    {
      const db = new FakeDb();
      const gh = new FakeGitHub();
      seedConnector(db, USER_A);
      const id = await seedProposal(db, gh);
      proposalRow(db, id).repo = "other";
      const res = await apply(id, deps(db, gh));
      expect(await res.json()).toMatchObject({ error: "PROPOSAL_INTEGRITY_FAILED", retryable: false });
    }
    // Non-retryable: unknown proposal.
    {
      const db = new FakeDb();
      const gh = new FakeGitHub();
      const res = await apply(crypto.randomUUID(), deps(db, gh));
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: "NOT_FOUND", retryable: false });
    }
    // Retryable: GitHub credential rejected.
    {
      const db = new FakeDb();
      const gh = new FakeGitHub();
      seedConnector(db, USER_A);
      const id = await seedProposal(db, gh);
      gh.rejectAuth = true;
      const res = await apply(id, deps(db, gh));
      expect(await res.json()).toMatchObject({ error: "CONNECTOR_AUTH_INVALID", retryable: true });
    }
    // Retryable: transient upstream failure.
    {
      const db = new FakeDb();
      const gh = new FakeGitHub();
      seedConnector(db, USER_A);
      const id = await seedProposal(db, gh);
      gh.dropResponseFor = "POST /repos/octo/demo/pulls";
      const res = await apply(id, deps(db, gh));
      expect(res.status).toBe(502);
      expect((await res.json()).retryable).toBe(true);
    }
    // Retryable: claim in progress (keeps Retry-After).
    {
      const db = new FakeDb();
      const gh = new FakeGitHub();
      seedConnector(db, USER_A);
      const id = await seedProposal(db, gh);
      proposalRow(db, id).status = "applying";
      proposalRow(db, id).updated_at = new Date(db.nowMs).toISOString();
      const res = await apply(id, deps(db, gh));
      expect(res.status).toBe(409);
      expect(res.headers.get("Retry-After")).toBe("5");
      expect(await res.json()).toMatchObject({ error: "PROPOSAL_IN_PROGRESS", retryable: true });
    }
  });
});

// ---------------------------------------------------------------------------
// (3) Migration 009 hardening (static: Migration 009 is not applied here)
// ---------------------------------------------------------------------------

describe("M7/M1/M5 migration 009 hardening", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/009_user_connectors.sql"), "utf8");

  it("uses an ARE-compilable control-character class (no \\x00 in brackets)", () => {
    expect(sql).toContain("v_path ~ '[\\x01-\\x1f\\x7f]'");
    expect(sql).not.toMatch(/\[\\x00-/);
  });

  it("constrains pr_url to GitHub pull request URLs at the database layer", () => {
    expect(sql).toContain(
      "pr_url is null or pr_url ~ '^https://github\\.com/[^/]+/[^/]+/pull/[0-9]+$'",
    );
    const pattern = new RegExp("^https://github\\.com/[^/]+/[^/]+/pull/[0-9]+$");
    expect(pattern.test("https://github.com/octo/demo/pull/7")).toBe(true);
    expect(pattern.test("https://evil.example/octo/demo/pull/7")).toBe(false);
  });

  it("guards sealed columns, terminal states, and status transitions with a BEFORE UPDATE trigger", () => {
    const fn = sql.slice(
      sql.indexOf("create or replace function public.guard_connector_edit_proposal_update()"),
      sql.indexOf("revoke all on function public.guard_connector_edit_proposal_update()"),
    );
    expect(fn).toContain("set search_path = ''");
    for (const column of [
      "user_id", "provider", "owner", "repo", "base_branch", "base_sha", "target_branch",
      "title", "description", "files_json", "idempotency_key", "created_at",
    ]) {
      expect(fn).toContain(`new.${column} is distinct from old.${column}`);
    }
    expect(fn).toContain("if old.status in ('applied', 'rejected') then");
    expect(fn).toContain("(old.status in ('pending', 'failed') and new.status in ('applying', 'rejected'))");
    expect(fn).toContain("(old.status = 'applying' and new.status in ('applying', 'applied', 'failed'))");
    expect(sql).toMatch(
      /create trigger trg_connector_edit_proposals_guard_update\s+before update on public\.connector_edit_proposals\s+for each row\s+execute function public\.guard_connector_edit_proposal_update\(\);/,
    );
    // RLS stays owner-only; no anon access is introduced.
    expect(sql).not.toMatch(/\bto anon\b/);
  });
});

// ---------------------------------------------------------------------------
// (4) Security, cost caps & git fidelity
// ---------------------------------------------------------------------------

describe("M2 sensitive files", () => {
  it("classifies secret files and sensitive proposal paths", () => {
    for (const p of [".env", "app/.env", ".env.local", "config/.ENV.production", "certs/server.pem", "tls.key", "id_rsa", "home/id_rsa.pub", ".npmrc", "pkg/.npmrc"]) {
      expect(isSensitiveSecretPath(p)).toBe(true);
    }
    for (const p of ["src/env.ts", "environment.md", ".envrc.example.md", "keys.ts", "docs/pem.md", "README.md"]) {
      expect(isSensitiveSecretPath(p)).toBe(false);
    }
    for (const p of [".github/workflows/ci.yml", ".github/CODEOWNERS", "package-lock.json", "web/yarn.lock", "pnpm-lock.yaml", "go.sum", ".npmrc", ".env"]) {
      expect(isSensitiveProposalPath(p)).toBe(true);
    }
    for (const p of ["src/app.ts", "github/notes.md", "docs/.github.md", "package.json"]) {
      expect(isSensitiveProposalPath(p)).toBe(false);
    }
  });

  it("blocks github_read_file on secret files with zero GitHub calls", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    gh.files.set(".env", "TOKEN=secret");
    const run = toolsFor(db, gh);
    for (const path of [".env", "config/.env.local", "certs/server.pem", "deploy.key", "id_rsa", ".npmrc"]) {
      const result = await run("github_read_file", { path });
      expect(result).toMatchObject({ ok: false, errorCode: "CONNECTOR_VALIDATION_ERROR" });
    }
    expect(gh.calls).toHaveLength(0);
  });

  it("refuses secret reads in the client itself and drops secret files from search results", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
    await expect(
      client.readFile({ accessToken: CLASSIC_PAT }, { owner: "octo", repo: "demo", path: "a/.env.production", ref: "main" }),
    ).rejects.toMatchObject({ code: "CONNECTOR_FORBIDDEN", statusCode: 403 });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          total_count: 2,
          items: [
            { path: ".env", sha: "a".repeat(40), repository: { full_name: "octo/demo" }, text_matches: [{ fragment: "API_KEY=sk_live" }] },
            { path: "src/a.ts", sha: "b".repeat(40), repository: { full_name: "octo/demo" }, text_matches: [{ fragment: "ok" }] },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const result = await client.searchCode({ accessToken: CLASSIC_PAT }, { owner: "octo", repo: "demo", query: "key", limit: 10 });
    expect(result.hits.map((h) => h.path)).toEqual(["src/a.ts"]);
    expect(JSON.stringify(result)).not.toContain("sk_live");
  });

  it("flags .github/**, lockfiles and .npmrc proposal files as sensitive in the UI payload", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    gh.files.set(".npmrc", "registry=https://registry.npmjs.org/\n");
    const result = await toolsFor(db, gh)("github_propose_edit", {
      title: "CI and deps",
      files: [
        { path: ".github/workflows/ci.yml", action: "create", content: "on: push\n" },
        { path: "package-lock.json", action: "create", content: "{}\n" },
        { path: ".npmrc", action: "update", content: "registry=https://example.com/\n" },
        { path: "src/app.ts", action: "delete" },
      ],
    });
    expect(result.ok).toBe(true);
    expect(result.uiPayload?.files).toEqual([
      { path: ".github/workflows/ci.yml", action: "create", additions: 1, deletions: 0, sensitive: true },
      { path: "package-lock.json", action: "create", additions: 1, deletions: 0, sensitive: true },
      { path: ".npmrc", action: "update", additions: 1, deletions: 1, sensitive: true },
      { path: "src/app.ts", action: "delete", additions: 0, deletions: 2, sensitive: false },
    ]);
    // The model-facing output carries no UI payload.
    expect(JSON.stringify(result.output)).not.toContain("sensitive");
  });
});

describe("M3 cost caps & rate limits", () => {
  it("caps cumulative connector tool output at 200 KiB per turn", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    const big = `${"x".repeat(999)}\n`.repeat(60);
    for (const name of ["a", "b", "c", "d"]) gh.files.set(`big/${name}.txt`, big);
    const run = toolsFor(db, gh);
    for (const name of ["a", "b", "c"]) {
      expect((await run("github_read_file", { path: `big/${name}.txt` })).ok).toBe(true);
    }
    const capped = await run("github_read_file", { path: "big/d.txt" });
    expect(capped).toMatchObject({ ok: false, errorCode: "CONNECTOR_OUTPUT_LIMIT" });
    expect(capped.summary).toContain(`${CONNECTOR_MAX_TOOL_OUTPUT_BYTES / 1024} KiB`);
    // A small read still fits in the remaining budget.
    expect((await run("github_read_file", { path: "README.md" })).ok).toBe(true);
  });

  it("caps non-expired pending proposals per user at 25 before any GitHub call", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    const pendingRow = (userId: string, ageMs: number) => ({
      id: crypto.randomUUID(),
      user_id: userId,
      status: "pending",
      created_at: new Date(db.nowMs - ageMs).toISOString(),
    });
    for (let i = 0; i < CONNECTOR_MAX_PENDING_PROPOSALS; i += 1) {
      db.tables.connector_edit_proposals.push(pendingRow(USER_A, 60_000));
    }
    db.tables.connector_edit_proposals.push(pendingRow(USER_B, 60_000));
    const args = { title: "More", files: [{ path: "src/app.ts", action: "update", content: "x\n" }] };
    const limited = await toolsFor(db, gh)("github_propose_edit", args);
    expect(limited).toMatchObject({ ok: false, errorCode: "CONNECTOR_PROPOSAL_LIMIT" });
    expect(gh.calls).toHaveLength(0);

    // Expired pending rows stop counting toward the cap.
    db.tables.connector_edit_proposals[0]!.created_at = new Date(db.nowMs - PROPOSAL_MAX_AGE_MS - DAY_MS).toISOString();
    expect((await toolsFor(db, gh)("github_propose_edit", args)).ok).toBe(true);
  });

  it("refuses applying or rejecting proposals older than 7 days (retryable: false)", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    proposalRow(db, id).created_at = new Date(db.nowMs - 8 * DAY_MS).toISOString();
    const applied = await apply(id, deps(db, gh));
    expect(applied.status).toBe(410);
    expect(await applied.json()).toMatchObject({ error: "PROPOSAL_EXPIRED", retryable: false });
    const rejected = await reject(id, deps(db, gh));
    expect(rejected.status).toBe(410);
    expect(await rejected.json()).toMatchObject({ error: "PROPOSAL_EXPIRED", retryable: false });
    expect(gh.calls).toHaveLength(0);
    expect(proposalRow(db, id).status).toBe("pending");
  });

  it("rate-limits apply and reject per user", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    const checkRateLimit = vi.fn(async () => ({ allowed: false, limit: 10, remaining: 0, retryAfterSeconds: 7 }));
    const d = deps(db, gh, USER_A, { checkRateLimit });
    const applied = await apply(id, d);
    expect(applied.status).toBe(429);
    expect(applied.headers.get("Retry-After")).toBe("7");
    expect(await applied.json()).toMatchObject({ error: "RATE_LIMITED", retryable: true });
    const rejected = await reject(id, d);
    expect(rejected.status).toBe(429);
    expect(checkRateLimit.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      `connector:github:apply:${USER_A}`,
      `connector:github:reject:${USER_A}`,
    ]);
    expect(gh.calls).toHaveLength(0);
    expect(proposalRow(db, id).status).toBe("pending");
  });
});

describe("M4/M6 git fidelity: file modes, symlinks, submodules", () => {
  const files = (list: ApplyProposalInput["files"]) => list;
  const entries = (pairs: [string, string, string][]) =>
    new Map(pairs.map(([path, mode, type]) => [path, { mode, type }]));

  it("preserves 100755 on update/delete and defaults to 100644", () => {
    const tree = buildProposalTreeEntries(
      files([
        { path: "bin/run.sh", action: "update", content: "#!/bin/sh\n", diffPreview: "" },
        { path: "bin/old.sh", action: "delete", diffPreview: "" },
        { path: "src/a.ts", action: "update", content: "a\n", diffPreview: "" },
        { path: "src/new.ts", action: "create", content: "n\n", diffPreview: "" },
      ]),
      entries([
        ["bin", "040000", "tree"],
        ["bin/run.sh", "100755", "blob"],
        ["bin/old.sh", "100755", "blob"],
        ["src", "040000", "tree"],
        ["src/a.ts", "100644", "blob"],
      ]),
    );
    expect(tree).toEqual([
      { path: "bin/run.sh", mode: "100755", type: "blob", content: "#!/bin/sh\n" },
      { path: "bin/old.sh", mode: "100755", type: "blob", sha: null },
      { path: "src/a.ts", mode: "100644", type: "blob", content: "a\n" },
      { path: "src/new.ts", mode: "100644", type: "blob", content: "n\n" },
    ]);
  });

  it("rejects symlinks (120000), submodules (160000), symlinked ancestors and base-tree contradictions", () => {
    const attempt = (file: ApplyProposalInput["files"][number], pairs: [string, string, string][]) => () =>
      buildProposalTreeEntries([file], entries(pairs), CLASSIC_PAT);
    expect(attempt({ path: "link", action: "update", content: "x", diffPreview: "" }, [["link", "120000", "blob"]])).toThrow(
      expect.objectContaining({ code: "CONNECTOR_VALIDATION_ERROR" }),
    );
    expect(attempt({ path: "link", action: "delete", diffPreview: "" }, [["link", "120000", "blob"]])).toThrow(/symbolic link/);
    expect(attempt({ path: "vendor/lib", action: "update", content: "x", diffPreview: "" }, [["vendor", "040000", "tree"], ["vendor/lib", "160000", "commit"]])).toThrow(/submodule/);
    expect(attempt({ path: "ln/new.ts", action: "create", content: "x", diffPreview: "" }, [["ln", "120000", "blob"]])).toThrow(/symbolic link or submodule/);
    expect(attempt({ path: "src/a.ts", action: "create", content: "x", diffPreview: "" }, [["src/a.ts", "100644", "blob"]])).toThrow(
      expect.objectContaining({ code: "CONNECTOR_CONFLICT" }),
    );
    expect(attempt({ path: "src/missing.ts", action: "update", content: "x", diffPreview: "" }, [])).toThrow(
      expect.objectContaining({ code: "CONNECTOR_CONFLICT" }),
    );
  });

  const jsonRes = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const approvedInput = (path: string): ApplyProposalInput => ({
    proposalId: "prop_modes",
    owner: "octo",
    repo: "demo",
    baseBranch: "main",
    baseSha: BASE_SHA,
    title: "Modes",
    description: "",
    idempotencyKey: "idem_modes_000001",
    files: [{ path, action: "update", content: "x\n", diffPreview: "+x" }],
    approval: { approvedByUserId: USER_A, proposalStatus: "applying" },
  });

  it("refuses a symlink before creating any branch, ref, tree or commit", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonRes({ message: "Not Found" }, 404))
      .mockResolvedValueOnce(jsonRes({ sha: BASE_SHA, tree: { sha: "2".repeat(40) } }))
      .mockResolvedValueOnce(
        jsonRes({ sha: "2".repeat(40), truncated: false, tree: [{ path: "link.ts", mode: "120000", type: "blob", sha: "3".repeat(40) }] }),
      );
    const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
    await expect(client.applyEditProposal({ accessToken: CLASSIC_PAT }, approvedInput("link.ts"))).rejects.toMatchObject({
      code: "CONNECTOR_VALIDATION_ERROR",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  });

  it("walks only the needed directories when the recursive tree is truncated", async () => {
    const ROOT = "2".repeat(40);
    const SUB = "5".repeat(40);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonRes({ message: "Not Found" }, 404))
      .mockResolvedValueOnce(jsonRes({ sha: BASE_SHA, tree: { sha: ROOT } }))
      .mockResolvedValueOnce(jsonRes({ sha: ROOT, truncated: true, tree: [] }))
      .mockResolvedValueOnce(jsonRes({ sha: ROOT, truncated: false, tree: [{ path: "vendor", mode: "040000", type: "tree", sha: SUB }] }))
      .mockResolvedValueOnce(
        jsonRes({ sha: SUB, truncated: false, tree: [{ path: "lib", mode: "160000", type: "commit", sha: "6".repeat(40) }] }),
      );
    const client = new GitHubConnectorClient({ fetchImpl: fetchMock });
    await expect(client.applyEditProposal({ accessToken: CLASSIC_PAT }, approvedInput("vendor/lib"))).rejects.toThrow(/submodule/);
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls[2]).toContain(`/git/trees/${ROOT}?recursive=1`);
    expect(urls[3]).toMatch(new RegExp(`/git/trees/${ROOT}$`));
    expect(urls[4]).toMatch(new RegExp(`/git/trees/${SUB}$`));
    expect(fetchMock.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  });
});

describe("L3/L7 search description & PR body mentions", () => {
  it("states that GitHub code search only indexes the default branch", () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    const toolSet = createConnectorToolSet({
      context: { provider: "github", owner: "octo", repo: "demo", branch: "feature/x" },
      userId: USER_A,
      supabase: db.client(),
      client: new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
      accessToken: CLASSIC_PAT,
      env: TEST_ENV,
    });
    const description = toolSet.tools.find((t) => t.functionName === "github_search_code")!.declaration.description!;
    expect(description).toContain("only indexes the repository's DEFAULT branch");
    expect(description).toContain("feature/x");
  });

  it("strips @mentions (users and teams) but keeps e-mail addresses and inline code", () => {
    expect(stripGitHubMentions("cc @octocat and @acme/core-team, mail a@b.com, see `@scope/pkg`")).toBe(
      "cc octocat and acme/core-team, mail a@b.com, see `@scope/pkg`",
    );
    expect(stripGitHubMentions("@lead please review")).toBe("lead please review");
    expect(buildPullRequestBody("Fixes it, thanks @octocat")).toBe(
      `Fixes it, thanks octocat\n\n---\n${PULL_REQUEST_AI_NOTICE}`,
    );
    expect(buildPullRequestBody("   ")).toBe(PULL_REQUEST_AI_NOTICE);
  });

  it("opens the PR with a mention-free body plus the AI notice", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    expect((await apply(id, deps(db, gh))).status).toBe(200);
    const prCall = gh.calls.find((c) => c.method === "POST" && c.path.endsWith("/pulls"))!;
    const body = (prCall.body as { body: string }).body;
    expect(body).toBe(`Thanks octocat for the report.\n\n---\n${PULL_REQUEST_AI_NOTICE}`);
    expect(body).not.toMatch(/@octocat/);
  });
});
