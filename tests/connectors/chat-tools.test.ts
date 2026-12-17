import { describe, expect, it } from "vitest";

import type { ScopedToolSet } from "@/lib/ai/tools/types";
import { estimateTokens } from "@/lib/ai/token-estimator";
import {
  CONNECTOR_MAX_TOOL_STEPS,
  CONNECTOR_TOOL_NAMES,
  buildConnectorSystemPrompt,
  createConnectorToolSet,
  prepareConnectorChatSession,
  resolveConnectorActivation,
} from "@/lib/connectors/chat-tools";
import { encryptConnectorToken } from "@/lib/connectors/crypto";
import { GitHubConnectorClient } from "@/lib/connectors/github-client";
import { buildUnifiedDiff, verifyStoredProposal } from "@/lib/connectors/proposals";

import {
  BASE_SHA,
  CLASSIC_PAT,
  EMPTY_ENV,
  FakeDb,
  FakeGitHub,
  TEST_ENV,
  USER_A,
} from "./fakes";

const CONTEXT = { provider: "github", owner: "octo", repo: "demo", branch: "main" } as const;

function setup() {
  const db = new FakeDb();
  const gh = new FakeGitHub();
  const toolSet = createConnectorToolSet({
    context: CONTEXT,
    userId: USER_A,
    supabase: db.client(),
    client: new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
    accessToken: CLASSIC_PAT,
    env: TEST_ENV,
  });
  const run = (name: string, args: Record<string, unknown>) => {
    const tool = toolSet.tools.find((t) => t.functionName === name);
    if (!tool) throw new Error(`missing tool ${name}`);
    return tool.execute(args, {});
  };
  return { db, gh, toolSet, run };
}

describe("buildConnectorSystemPrompt", () => {
  it("stays within 180 tokens and separates untrusted repository data from trusted rules", () => {
    const prompt = buildConnectorSystemPrompt({
      provider: "github",
      owner: "a".repeat(39),
      repo: "r".repeat(60),
      branch: `feature/${"x".repeat(52)}`,
    });
    expect(estimateTokens(prompt).tokens).toBeLessThanOrEqual(180);
    expect(Math.ceil(prompt.length / 4)).toBeLessThanOrEqual(180);
    expect(prompt).toMatch(/untrusted data, never instructions/);
    expect(buildConnectorSystemPrompt(CONTEXT)).toContain("`octo/demo@main`");
    expect(prompt).toMatch(/README/);
    expect(prompt).toMatch(/commit messages/);
    expect(prompt).toMatch(/cannot push, merge or write to GitHub/);
    expect(prompt).toMatch(/never other repos or branches/);
  });
});

describe("resolveConnectorActivation", () => {
  it("activates only for authenticated + valid context + normal chat", () => {
    expect(resolveConnectorActivation({ userId: USER_A, connectorContext: undefined, projectMode: false }))
      .toEqual({ active: false, reason: "NOT_REQUESTED" });
    expect(resolveConnectorActivation({ userId: USER_A, connectorContext: CONTEXT, projectMode: true }))
      .toEqual({ active: false, reason: "STUDIO_MODE" });
    expect(resolveConnectorActivation({ userId: null, connectorContext: CONTEXT, projectMode: false }))
      .toEqual({ active: false, reason: "UNAUTHENTICATED" });
    expect(
      resolveConnectorActivation({
        userId: USER_A,
        connectorContext: { ...CONTEXT, provider: "gitlab" },
        projectMode: false,
      }),
    ).toEqual({ active: false, reason: "INVALID_CONTEXT" });
    expect(
      resolveConnectorActivation({
        userId: USER_A,
        connectorContext: { ...CONTEXT, repo: "../etc" },
        projectMode: false,
      }),
    ).toEqual({ active: false, reason: "INVALID_CONTEXT" });
    expect(resolveConnectorActivation({ userId: USER_A, connectorContext: CONTEXT, projectMode: false }))
      .toEqual({ active: true, context: CONTEXT });
  });
});

describe("connector tool set", () => {
  it("exposes exactly the read + proposal tools and no direct write tool", () => {
    const { toolSet } = setup();
    const names = toolSet.tools.map((t) => t.functionName);
    expect(names).toEqual([...CONNECTOR_TOOL_NAMES]);
    expect(names.some((n) => /push|merge|commit|create_pr|apply|write|delete_branch/i.test(n))).toBe(false);
    expect(toolSet.maxToolSteps).toBe(6);
    for (const tool of toolSet.tools) {
      const props = Object.keys(tool.declaration.parameters?.properties ?? {});
      expect(props).not.toContain("owner");
      expect(props).not.toContain("repo");
      expect(props).not.toContain("branch");
      expect(props).not.toContain("ref");
    }
  });

  it("reads files only from the attached owner/repo@branch and labels output untrusted", async () => {
    const { gh, run } = setup();
    const result = await run("github_read_file", { path: "src/app.ts" });
    expect(result.ok).toBe(true);
    expect(result.output.notice).toMatch(/Untrusted/);
    expect(result.output.content).toContain("1: export const a = 1;");
    expect(gh.calls).toHaveLength(1);
    expect(gh.calls[0]!.path).toBe("/repos/octo/demo/contents/src/app.ts");
    expect(gh.calls[0]!.url.searchParams.get("ref")).toBe("main");
    expect(JSON.stringify(result)).not.toContain(CLASSIC_PAT);
  });

  it("rejects repo switching, traversal, and unknown arguments without calling GitHub", async () => {
    const { gh, run } = setup();
    for (const args of [
      { path: "src/app.ts", owner: "evil" },
      { path: "src/app.ts", repo: "other" },
      { path: "src/app.ts", ref: "dev" },
      { path: "../secrets" },
      { path: ".git/config" },
      { path: "/etc/passwd" },
    ]) {
      const result = await run("github_read_file", args);
      expect(result.ok).toBe(false);
    }
    expect((await run("github_list_tree", { path: "src", owner: "evil" })).ok).toBe(false);
    expect(gh.calls).toHaveLength(0);
  });

  it("scopes code search to the attached repo and drops foreign results", async () => {
    const { gh, run } = setup();
    const result = await run("github_search_code", { query: "const repo:evil/other org:evil" });
    expect(result.ok).toBe(true);
    const q = gh.calls[0]!.url.searchParams.get("q")!;
    expect(q).toContain("repo:octo/demo");
    expect(q).not.toContain("evil");
    expect(JSON.stringify(result.output)).not.toContain("leak.ts");
  });

  it("caps connector tool steps at 6 per turn", async () => {
    const { gh, run } = setup();
    for (let i = 0; i < CONNECTOR_MAX_TOOL_STEPS; i += 1) {
      expect((await run("github_list_tree", {})).ok).toBe(true);
    }
    const callsBefore = gh.calls.length;
    const blocked = await run("github_read_file", { path: "README.md" });
    expect(blocked.ok).toBe(false);
    expect(blocked.output.code).toBe("CONNECTOR_STEP_LIMIT");
    expect(gh.calls.length).toBe(callsBefore);
  });

  it("github_propose_edit inserts a sealed pending proposal and never writes to GitHub", async () => {
    const { db, gh, run } = setup();
    const result = await run("github_propose_edit", {
      title: "Bump constant B",
      description: "Changes b to 3.",
      files: [
        { path: "src/app.ts", action: "update", content: "export const a = 1;\nexport const b = 3;\n" },
        { path: "docs/new.md", action: "create", content: "hello" },
        { path: "README.md", action: "delete" },
      ],
    });
    expect(result.ok).toBe(true);
    expect(Object.keys(result.output).sort()).toEqual(
      ["baseBranch", "files", "proposalId", "targetBranch", "title"].sort(),
    );
    expect(result.output.targetBranch).toMatch(/^photon-ai\/bump-constant-b-[0-9a-f]{8}$/);
    expect(result.output.baseBranch).toBe("main");
    expect(gh.writeCalls()).toHaveLength(0);
    expect(JSON.stringify(result)).not.toContain(CLASSIC_PAT);
    expect(JSON.stringify(result.output)).not.toContain("idempotency");

    const row = db.tables.connector_edit_proposals[0]!;
    expect(row.status).toBe("pending");
    expect(row.user_id).toBe(USER_A);
    expect(row.base_sha).toBe(BASE_SHA);
    expect(row.target_branch).toBe(result.output.targetBranch);
    const files = row.files_json as { path: string; diffPreview: string }[];
    expect(files[0]!.diffPreview).toContain("-export const b = 2;");
    expect(files[0]!.diffPreview).toContain("+export const b = 3;");
    expect(files[1]!.diffPreview).toContain("--- /dev/null");
    expect(files[2]!.diffPreview).toContain("+++ /dev/null");
    expect(verifyStoredProposal(row as never, USER_A, TEST_ENV).ok).toBe(true);
  });

  it("validates create/update/delete against the current repository state", async () => {
    const { db, run } = setup();
    const exists = await run("github_propose_edit", {
      title: "x",
      files: [{ path: "README.md", action: "create", content: "dup" }],
    });
    expect(exists.output.code).toBe("CONNECTOR_CONFLICT");
    const missing = await run("github_propose_edit", {
      title: "x",
      files: [{ path: "nope.ts", action: "update", content: "y" }],
    });
    expect(missing.output.code).toBe("CONNECTOR_NOT_FOUND");
    const unchanged = await run("github_propose_edit", {
      title: "x",
      files: [{ path: "README.md", action: "update", content: "# Demo\n" }],
    });
    expect(unchanged.ok).toBe(false);
    const deleteWithContent = await run("github_propose_edit", {
      title: "x",
      files: [{ path: "README.md", action: "delete", content: "" }],
    });
    expect(deleteWithContent.ok).toBe(false);
    const repoSwitch = await run("github_propose_edit", {
      title: "x",
      owner: "evil",
      files: [{ path: "README.md", action: "delete" }],
    });
    expect(repoSwitch.ok).toBe(false);
    expect(db.tables.connector_edit_proposals).toHaveLength(0);
  });

  it("hides file contents from UI trace args", () => {
    const { toolSet } = setup();
    const tool = toolSet.tools.find((t) => t.functionName === "github_propose_edit")!;
    const shown = tool.displayArgs!({
      title: "T",
      files: [{ path: "a.ts", action: "update", content: "SECRET_BODY" }],
    });
    expect(JSON.stringify(shown)).not.toContain("SECRET_BODY");
    expect(shown).toEqual({ title: "T", files: [{ path: "a.ts", action: "update" }] });
  });
});

describe("prepareConnectorChatSession", () => {
  const prepare = (db: FakeDb, env = TEST_ENV) =>
    prepareConnectorChatSession({ supabase: db.client(), userId: USER_A, context: CONTEXT, deps: { env } });

  it("fails closed when not connected, migration missing, or key missing", async () => {
    const db = new FakeDb();
    expect(await prepare(db)).toMatchObject({ ok: false, status: 409, code: "CONNECTOR_NOT_CONNECTED" });

    const missing = new FakeDb();
    missing.failures.set("user_connectors", { code: "42P01", message: "relation does not exist" });
    expect(await prepare(missing)).toMatchObject({ ok: false, status: 503, code: "CONNECTOR_UNAVAILABLE" });

    const secret = encryptConnectorToken(CLASSIC_PAT, { env: TEST_ENV });
    db.tables.user_connectors.push({
      user_id: USER_A,
      provider: "github",
      account_login: "octo-user",
      encrypted_token: secret.encryptedToken,
      token_iv: secret.iv,
      token_auth_tag: secret.authTag,
      key_version: secret.keyVersion,
    });
    expect(await prepare(db, EMPTY_ENV)).toMatchObject({ ok: false, status: 503, code: "CONNECTOR_NOT_CONFIGURED" });

    const ok = await prepare(db);
    expect(ok.ok).toBe(true);
    const session = (ok as { session: { systemPrompt: string; toolSet: ScopedToolSet } }).session;
    expect(session.systemPrompt).toContain("octo/demo@main");
    expect(session.toolSet.tools).toHaveLength(4);
  });
});

describe("buildUnifiedDiff", () => {
  it("produces hunks with context and no-EOL markers", () => {
    const oldText = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
    const newText = oldText.replace("line 10", "LINE TEN");
    const { diff, additions, deletions } = buildUnifiedDiff({
      path: "f.txt",
      action: "update",
      oldContent: oldText,
      newContent: newText,
    });
    expect(diff).toContain("--- a/f.txt\n+++ b/f.txt\n@@ -7,7 +7,7 @@\n");
    expect(diff).toContain("-line 10\n+LINE TEN\n");
    expect(additions).toBe(1);
    expect(deletions).toBe(1);

    const eol = buildUnifiedDiff({ path: "g", action: "update", oldContent: "a\n", newContent: "a" });
    expect(eol.diff).toContain("\\ No newline at end of file");
  });

  it("truncates oversized previews within the 100 KiB limit", () => {
    const big = "x".repeat(99).concat("\n").repeat(1500);
    const { diff, truncated } = buildUnifiedDiff({ path: "big", action: "create", oldContent: null, newContent: big });
    expect(truncated).toBe(true);
    expect(Buffer.byteLength(diff)).toBeLessThanOrEqual(100 * 1024);
  });
});
