import type { User } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createConnectorToolSet } from "@/lib/connectors/chat-tools";
import { encryptConnectorToken } from "@/lib/connectors/crypto";
import { GitHubConnectorClient } from "@/lib/connectors/github-client";
import {
  APPLYING_STALE_AFTER_MS,
  applyGitHubProposal,
  connectGitHubConnector,
  disconnectGitHubConnector,
  getGitHubConnectorStatus,
  listGitHubConnectorBranches,
  listGitHubConnectorRepos,
  rejectGitHubProposal,
  type GitHubConnectorDependencies,
} from "@/lib/connectors/github-service";

import {
  BASE_SHA,
  CLASSIC_PAT,
  EMPTY_ENV,
  FINE_GRAINED_PAT,
  FakeDb,
  FakeGitHub,
  TEST_ENV,
  USER_A,
  USER_B,
} from "./fakes";

const ORIGIN = "http://localhost:3000";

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
        : {
            ok: false,
            response: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }),
          },
    createClient: () => new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
    checkRateLimit: async () => ({ allowed: true, limit: 10, remaining: 9, retryAfterSeconds: 0 }),
    env: TEST_ENV,
    now: () => db.nowMs,
    ...extra,
  };
}

const req = (path: string, init: { method?: string; body?: unknown; origin?: string | null } = {}) => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.origin !== null) headers.origin = init.origin ?? ORIGIN;
  return new NextRequest(`${ORIGIN}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
};

function seedConnector(db: FakeDb, userId: string, token = CLASSIC_PAT) {
  const secret = encryptConnectorToken(token, { env: TEST_ENV });
  db.tables.user_connectors.push({
    id: crypto.randomUUID(),
    user_id: userId,
    provider: "github",
    auth_type: "pat",
    account_login: `login-${userId.slice(0, 4)}`,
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

async function seedProposal(db: FakeDb, gh: FakeGitHub, userId = USER_A): Promise<string> {
  const toolSet = createConnectorToolSet({
    context: { provider: "github", owner: gh.owner, repo: gh.repo, branch: "main" },
    userId,
    supabase: db.client(),
    client: new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
    accessToken: CLASSIC_PAT,
    env: TEST_ENV,
  });
  const tool = toolSet.tools.find((t) => t.functionName === "github_propose_edit")!;
  const result = await tool.execute(
    {
      title: "Update app constant",
      files: [{ path: "src/app.ts", action: "update", content: "export const a = 42;\n" }],
    },
    {},
  );
  expect(result.ok).toBe(true);
  gh.calls.length = 0;
  return String(result.output.proposalId);
}

const apply = (id: string, d: GitHubConnectorDependencies) =>
  applyGitHubProposal(req(`/api/connectors/github/proposals/${id}/apply`, { method: "POST" }), id, d);
const reject = (id: string, d: GitHubConnectorDependencies) =>
  rejectGitHubProposal(req(`/api/connectors/github/proposals/${id}/reject`, { method: "POST" }), id, d);
const proposalRow = (db: FakeDb, id: string) =>
  db.tables.connector_edit_proposals.find((r) => r.id === id)!;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("auth & configuration guards", () => {
  it("returns 401 for every route when unauthenticated", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    const d = deps(db, gh, null);
    const id = crypto.randomUUID();
    const responses = await Promise.all([
      getGitHubConnectorStatus(d),
      connectGitHubConnector(req("/c", { method: "POST", body: { token: CLASSIC_PAT } }), d),
      disconnectGitHubConnector(req("/d", { method: "DELETE" }), d),
      listGitHubConnectorRepos(req("/r"), d),
      listGitHubConnectorBranches(req("/b?owner=octo&repo=demo"), d),
      apply(id, d),
      reject(id, d),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401, 401]);
    expect(db.accessed).toHaveLength(0);
    expect(gh.calls).toHaveLength(0);
  });

  it("returns 503 CONNECTOR_UNAVAILABLE when Migration 009 is missing (42P01)", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    db.failures.set("user_connectors", { code: "42P01", message: "relation does not exist" });
    db.failures.set("connector_edit_proposals", { code: "42P01", message: "relation does not exist" });
    const d = deps(db, gh);
    const status = await getGitHubConnectorStatus(d);
    expect(status.status).toBe(503);
    expect((await status.json()).error).toBe("CONNECTOR_UNAVAILABLE");
    const connect = await connectGitHubConnector(req("/c", { method: "POST", body: { token: CLASSIC_PAT } }), d);
    expect(connect.status).toBe(503);
    expect((await connect.json()).error).toBe("CONNECTOR_UNAVAILABLE");
    expect((await listGitHubConnectorRepos(req("/r"), d)).status).toBe(503);
    expect((await reject(crypto.randomUUID(), d)).status).toBe(503);
    expect(gh.calls).toHaveLength(0);
  });

  it("returns 503 CONNECTOR_NOT_CONFIGURED when the encryption key is missing", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const d = deps(db, gh, USER_A, { env: EMPTY_ENV });
    for (const res of [
      await getGitHubConnectorStatus(d),
      await connectGitHubConnector(req("/c", { method: "POST", body: { token: CLASSIC_PAT } }), d),
      await listGitHubConnectorRepos(req("/r"), d),
      await listGitHubConnectorBranches(req("/b?owner=octo&repo=demo"), d),
      await apply(crypto.randomUUID(), d),
    ]) {
      expect(res.status).toBe(503);
      expect((await res.json()).error).toBe("CONNECTOR_NOT_CONFIGURED");
    }
    expect(gh.calls).toHaveLength(0);
  });

  it("rejects cross-origin state-changing requests", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    const res = await connectGitHubConnector(
      req("/c", { method: "POST", body: { token: CLASSIC_PAT }, origin: "https://evil.example" }),
      deps(db, gh),
    );
    expect(res.status).toBe(403);
    expect(gh.calls).toHaveLength(0);
  });
});

describe("connect / status / disconnect", () => {
  it("validates the PAT with GitHub, stores it encrypted, and never returns or logs it", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")];
    const d = deps(db, gh);

    const res = await connectGitHubConnector(req("/c", { method: "POST", body: { token: CLASSIC_PAT } }), d);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ connected: true, accountLogin: "octo-user", permissionCheck: "oauth_scopes" });
    expect(gh.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /user"]);
    expect(gh.calls[0]!.auth).toBe(`Bearer ${CLASSIC_PAT}`);

    const row = db.tables.user_connectors[0]!;
    expect(row.user_id).toBe(USER_A);
    expect(row.encrypted_token).not.toContain(CLASSIC_PAT);
    expect(JSON.stringify(body)).not.toContain(CLASSIC_PAT);

    const status = await getGitHubConnectorStatus(d);
    const statusBody = await status.json();
    expect(Object.keys(statusBody).sort()).toEqual([
      "accountLogin",
      "authType",
      "avatarUrl",
      "connected",
      "oauthAvailable",
      "scopes",
      "updatedAt",
    ]);
    expect(statusBody).toMatchObject({ authType: "pat", oauthAvailable: false });
    const serialized = JSON.stringify(statusBody);
    for (const secret of [CLASSIC_PAT, row.encrypted_token, row.token_iv, row.token_auth_tag]) {
      expect(serialized).not.toContain(String(secret));
    }
    for (const spy of logs) {
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(CLASSIC_PAT);
    }
  });

  it("does not claim scope headers verify fine-grained PAT permissions", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    gh.scopesHeader = null;
    const res = await connectGitHubConnector(req("/c", { method: "POST", body: { token: FINE_GRAINED_PAT } }), deps(db, gh));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.permissionCheck).toBe("per_repository");
    expect(body.scopes).toEqual([]);
  });

  it("rejects classic tokens without repo scope, invalid formats, and GitHub-rejected tokens", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    gh.scopesHeader = "read:user";
    const d = deps(db, gh);
    const scope = await connectGitHubConnector(req("/c", { method: "POST", body: { token: CLASSIC_PAT } }), d);
    expect(scope.status).toBe(403);
    expect((await scope.json()).error).toBe("CONNECTOR_INSUFFICIENT_SCOPE");

    const format = await connectGitHubConnector(req("/c", { method: "POST", body: { token: "not-a-token-value-123" } }), d);
    expect(format.status).toBe(400);

    gh.rejectAuth = true;
    const rejected = await connectGitHubConnector(req("/c", { method: "POST", body: { token: CLASSIC_PAT } }), d);
    expect(rejected.status).toBe(400);
    const rejectedBody = await rejected.json();
    expect(rejectedBody.error).toBe("CONNECTOR_AUTH_INVALID");
    expect(JSON.stringify(rejectedBody)).not.toContain(CLASSIC_PAT);
    expect(db.tables.user_connectors).toHaveLength(0);
  });

  it("disconnect deletes only the authenticated user's GitHub connection", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    seedConnector(db, USER_B);
    const res = await disconnectGitHubConnector(req("/d", { method: "DELETE" }), deps(db, gh, USER_B));
    expect(res.status).toBe(200);
    expect((await res.json()).connected).toBe(false);
    expect(db.tables.user_connectors.map((r) => r.user_id)).toEqual([USER_A]);

    const statusB = await (await getGitHubConnectorStatus(deps(db, gh, USER_B))).json();
    expect(statusB.connected).toBe(false);
    const statusA = await (await getGitHubConnectorStatus(deps(db, gh, USER_A))).json();
    expect(statusA.connected).toBe(true);
  });
});

describe("repos & branches", () => {
  it("lists at most 50 repositories with defaultBranch and supports ?q=", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    gh.repos = Array.from({ length: 120 }, (_, i) => ({
      owner: "octo",
      name: i % 2 ? `widget-${i}` : `tool-${i}`,
      default_branch: i === 0 ? "develop" : "main",
    }));
    const d = deps(db, gh);
    const all = await (await listGitHubConnectorRepos(req("/r"), d)).json();
    expect(all.repositories).toHaveLength(50);
    expect(all.repositories[0]).toMatchObject({ fullName: "octo/tool-0", defaultBranch: "develop" });
    expect(gh.calls[0]!.url.searchParams.get("per_page")).toBe("50");

    const filtered = await (await listGitHubConnectorRepos(req("/r?q=widget"), d)).json();
    expect(filtered.repositories.length).toBeGreaterThan(0);
    expect(filtered.repositories.length).toBeLessThanOrEqual(50);
    expect(filtered.repositories.every((r: { name: string }) => r.name.startsWith("widget"))).toBe(true);
    expect(JSON.stringify(filtered)).not.toContain(CLASSIC_PAT);
  });

  it("validates owner/repo and verifies access with the connected credential", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const d = deps(db, gh);
    expect((await listGitHubConnectorBranches(req("/b?owner=../x&repo=demo"), d)).status).toBe(400);
    expect((await listGitHubConnectorBranches(req("/b?owner=octo"), d)).status).toBe(400);
    expect(gh.calls).toHaveLength(0);

    const forbidden = await listGitHubConnectorBranches(req("/b?owner=private&repo=secret"), d);
    expect(forbidden.status).toBe(404);

    const ok = await listGitHubConnectorBranches(req("/b?owner=octo&repo=demo"), d);
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.defaultBranch).toBe("main");
    expect(body.branches).toEqual([{ name: "main", isProtected: true }]);
    expect(gh.calls.every((c) => c.auth === `Bearer ${CLASSIC_PAT}`)).toBe(true);
  });

  it("returns 409 CONNECTOR_NOT_CONNECTED when the user has no connection", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_B);
    const res = await listGitHubConnectorRepos(req("/r"), deps(db, gh, USER_A));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("CONNECTOR_NOT_CONNECTED");
  });
});

describe("proposal apply", () => {
  it("returns 404 for proposals owned by another user (apply & reject)", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    seedConnector(db, USER_B);
    const id = await seedProposal(db, gh, USER_A);
    expect((await apply(id, deps(db, gh, USER_B))).status).toBe(404);
    expect((await reject(id, deps(db, gh, USER_B))).status).toBe(404);
    expect((await apply("not-a-uuid", deps(db, gh, USER_B))).status).toBe(404);
    expect(proposalRow(db, id).status).toBe("pending");
    expect(gh.calls).toHaveLength(0);
  });

  it("applies once: branch + commit + PR, then marks applied", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    const res = await apply(id, deps(db, gh));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: "applied", prNumber: 1, replayed: false });
    expect(body.branchName).toMatch(/^photon-ai\/update-app-constant-[0-9a-f]{8}$/);
    expect(body.prUrl).toBe("https://github.com/octo/demo/pull/1");
    expect(gh.branches.get(body.branchName)).toBe(body.commitSha);
    expect(gh.branches.get("main")).toBe(BASE_SHA);
    expect(gh.writeCalls().some((c) => c.path.endsWith("/git/refs/heads/main"))).toBe(false);
    const row = proposalRow(db, id);
    expect(row).toMatchObject({ status: "applied", pr_number: 1, commit_sha: body.commitSha });
    expect(JSON.stringify(body)).not.toContain(CLASSIC_PAT);
  });

  it("blocks concurrent duplicate clicks without creating duplicate PRs", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    const d = deps(db, gh);
    const [first, second] = await Promise.all([apply(id, d), apply(id, d)]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);
    const conflict = first.status === 409 ? first : second;
    expect((await conflict.json()).error).toBe("PROPOSAL_IN_PROGRESS");
    expect(gh.pulls).toHaveLength(1);
    expect(gh.calls.filter((c) => c.method === "POST" && c.path.endsWith("/pulls"))).toHaveLength(1);
  });

  it("replays the existing result for retries after a lost HTTP response (no GitHub calls)", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    const d = deps(db, gh);
    const firstBody = await (await apply(id, d)).json();
    gh.calls.length = 0;
    const retry = await apply(id, d);
    expect(retry.status).toBe(200);
    const retryBody = await retry.json();
    expect(retryBody).toMatchObject({
      replayed: true,
      prUrl: firstBody.prUrl,
      branchName: firstBody.branchName,
      commitSha: firstBody.commitSha,
    });
    expect(gh.calls).toHaveLength(0);
  });

  it("reconciles a lost GitHub response mid-apply on retry without duplicate PRs", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    const d = deps(db, gh);
    gh.dropResponseFor = "POST /repos/octo/demo/pulls";
    const failed = await apply(id, d);
    expect(failed.status).toBe(502);
    expect(JSON.stringify(await failed.json())).not.toContain(CLASSIC_PAT);
    expect(proposalRow(db, id).status).toBe("failed");
    expect(gh.pulls).toHaveLength(1);
    const commitCount = gh.commits.size;

    const retry = await apply(id, d);
    expect(retry.status).toBe(200);
    const body = await retry.json();
    expect(body.prNumber).toBe(1);
    expect(gh.pulls).toHaveLength(1);
    expect(gh.commits.size).toBe(commitCount);
    expect(proposalRow(db, id).status).toBe("applied");
  });

  it("recovers a stale `applying` claim but rejects a fresh one", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    const row = proposalRow(db, id);
    row.status = "applying";
    row.updated_at = new Date(db.nowMs).toISOString();
    const d = deps(db, gh);
    expect((await apply(id, d)).status).toBe(409);
    db.nowMs += APPLYING_STALE_AFTER_MS + 60_000;
    const recovered = await apply(id, d);
    expect(recovered.status).toBe(200);
    expect(gh.pulls).toHaveLength(1);
  });

  it("rejects base_sha drift without rebasing or writing to GitHub", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const id = await seedProposal(db, gh);
    gh.branches.set("main", "9".repeat(40));
    const res = await apply(id, deps(db, gh));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("BASE_SHA_DRIFT");
    expect(gh.writeCalls()).toHaveLength(0);
    expect(proposalRow(db, id).status).toBe("failed");
  });

  it("rejects tampered proposals (files, repo, target branch) before any GitHub write", async () => {
    const tamperings: ((row: Record<string, unknown>) => void)[] = [
      (row) => {
        const files = row.files_json as { content: string }[];
        files[0]!.content = "malicious();\n";
      },
      (row) => {
        row.repo = "other-repo";
      },
      (row) => {
        row.base_sha = "c".repeat(40);
      },
      (row) => {
        row.target_branch = "photon-ai/evil-deadbeef";
      },
      (row) => {
        row.idempotency_key = "pv1.0000000000000000." + "0".repeat(64);
      },
    ];
    for (const tamper of tamperings) {
      const db = new FakeDb();
      const gh = new FakeGitHub();
      seedConnector(db, USER_A);
      const id = await seedProposal(db, gh);
      tamper(proposalRow(db, id));
      const res = await apply(id, deps(db, gh));
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe("PROPOSAL_INTEGRITY_FAILED");
      expect(gh.calls).toHaveLength(0);
      expect(proposalRow(db, id).status).toBe("pending");
    }
  });

  it("never reopens rejected proposals and never re-applies applied ones", async () => {
    const db = new FakeDb();
    const gh = new FakeGitHub();
    seedConnector(db, USER_A);
    const d = deps(db, gh);

    const rejectedId = await seedProposal(db, gh);
    const rejectRes = await reject(rejectedId, d);
    expect(rejectRes.status).toBe(200);
    expect((await rejectRes.json()).replayed).toBe(false);
    const applyRejected = await apply(rejectedId, d);
    expect(applyRejected.status).toBe(409);
    expect((await applyRejected.json()).error).toBe("PROPOSAL_REJECTED");
    expect((await (await reject(rejectedId, d)).json()).replayed).toBe(true);
    expect(proposalRow(db, rejectedId).status).toBe("rejected");
    expect(gh.calls).toHaveLength(0);

    const appliedId = await seedProposal(db, gh);
    expect((await apply(appliedId, d)).status).toBe(200);
    const rejectApplied = await reject(appliedId, d);
    expect(rejectApplied.status).toBe(409);
    expect((await rejectApplied.json()).error).toBe("PROPOSAL_ALREADY_APPLIED");
    expect(proposalRow(db, appliedId).status).toBe("applied");
    expect(gh.pulls).toHaveLength(1);
  });
});
