import type { GenerateContentResponse } from "@google/genai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MODEL_ID } from "@/config/models";
import { PLAN_LIMITS } from "@/config/plans";
import { GeminiProvider } from "@/lib/ai/gemini-provider";
import type { StreamEvent } from "@/lib/ai/types";
import { createConnectorToolSet } from "@/lib/connectors/chat-tools";
import {
  CONNECTOR_EDIT_MAX_OUTPUT_TOKENS,
  CONNECTOR_EDIT_MIN_OUTPUT_TOKENS,
  computeEditOutputBudget,
  findElidedLine,
  resolveConnectorEditTokenCap,
} from "@/lib/connectors/edit-output";
import { GitHubConnectorClient } from "@/lib/connectors/github-client";
import { buildUnifiedDiff, isReviewableDiff } from "@/lib/connectors/proposals";

import { CLASSIC_PAT, FakeDb, FakeGitHub, TEST_ENV, USER_A } from "./fakes";

const CONTEXT = { provider: "github", owner: "octo", repo: "demo", branch: "main" } as const;
const FREE = PLAN_LIMITS.free.maxOutputTokens;
const BIG_FILE = Array.from(
  { length: 700 },
  (_, i) => `export const value${i} = "some realistic line of source ${i}";`,
).join("\n");

type Call = { name: string; args: Record<string, unknown> };
interface Round {
  readonly calls?: readonly Call[];
  readonly text?: string;
  readonly finish?: string;
  readonly throws?: boolean;
}

function setup(rounds: readonly Round[], env: NodeJS.ProcessEnv = TEST_ENV) {
  const db = new FakeDb();
  const gh = new FakeGitHub();
  gh.files.set("src/big.ts", BIG_FILE);
  const toolSet = createConnectorToolSet({
    context: CONTEXT,
    userId: USER_A,
    supabase: db.client(),
    client: new GitHubConnectorClient({ fetchImpl: gh.fetchImpl }),
    accessToken: CLASSIC_PAT,
    provider: "gemini",
    env,
    now: () => db.nowMs,
  });
  const budgets: (number | undefined)[] = [];
  const provider = new GeminiProvider({
    apiKey: "k",
    clientFactory: () => ({
      models: {
        async generateContentStream(params) {
          budgets.push(params.config?.maxOutputTokens);
          const round = rounds[budgets.length - 1] ?? { text: "done", finish: "STOP" };
          async function* gen(): AsyncGenerator<GenerateContentResponse> {
            const parts = [
              ...(round.text ? [{ text: round.text }] : []),
              ...(round.calls ?? []).map((functionCall) => ({ functionCall })),
            ];
            if (parts.length > 0) {
              yield { candidates: [{ content: { parts } }] } as unknown as GenerateContentResponse;
            }
            if (round.throws) throw new Error("socket closed: internal-host-9");
            if (round.finish) {
              yield { candidates: [{ finishReason: round.finish }] } as unknown as GenerateContentResponse;
            }
          }
          return gen();
        },
      },
    }),
  });
  const run = async (scoped = true, locale: "en" | "ar" = "en") => {
    const events: StreamEvent[] = [];
    for await (const event of provider.generateStream({
      model: DEFAULT_MODEL_ID,
      messages: [{ role: "user", content: "edit" }],
      maxOutputTokens: FREE,
      locale,
      ...(scoped ? { scopedTools: toolSet } : {}),
    })) {
      events.push(event);
    }
    return events;
  };
  const tool = (name: string, args: Record<string, unknown>) =>
    toolSet.tools.find((t) => t.functionName === name)!.execute(args, {});
  const proposals = () => db.tables.connector_edit_proposals;
  return { db, gh, toolSet, budgets, run, tool, proposals };
}

const update = (path: string, content?: string) => ({
  path,
  action: "update",
  ...(content === undefined ? {} : { content }),
});
const propose = (...files: Record<string, unknown>[]): Call => ({
  name: "github_propose_edit",
  args: { title: "Edit", files },
});
const read = (path: string, extra: Record<string, unknown> = {}): Call => ({
  name: "github_read_file",
  args: { path, ...extra },
});
const SMALL = "export const a = 2;\nexport const b = 2;\n";
const last = (events: StreamEvent[]) => events[events.length - 1]!;

afterEach(() => vi.unstubAllEnvs());

describe("connector edit output budget", () => {
  it("sizes the budget from the file that was read and still drafts the proposal", async () => {
    const edited = BIG_FILE.replace("value0", "renamed0");
    const t = setup([
      { calls: [read("src/big.ts")], finish: "STOP" },
      { calls: [propose(update("src/big.ts", edited))], finish: "STOP" },
    ]);
    const events = await t.run();
    expect(t.budgets[0]).toBe(CONNECTOR_EDIT_MIN_OUTPUT_TOKENS);
    // Must exceed what the whole file needs (about 4 characters per token).
    expect(t.budgets[1]).toBeGreaterThan(BIG_FILE.length / 4);
    expect(t.budgets[1]).toBeLessThanOrEqual(CONNECTOR_EDIT_MAX_OUTPUT_TOKENS);
    expect(last(events).type).toBe("done");
    expect(t.proposals()).toHaveLength(1);
    expect((t.proposals()[0]!.files_json as { content: string }[])[0]!.content).toBe(edited);
    expect(t.gh.writeCalls()).toHaveLength(0);
  });

  it("drafts small edits as before", async () => {
    const t = setup([{ calls: [propose(update("src/app.ts", SMALL))], finish: "STOP" }]);
    await t.run();
    expect(t.proposals()).toMatchObject([{ status: "pending" }]);
  });

  it("never exceeds the provider limit, whatever the server setting says", () => {
    const env = (value: string) => ({ CONNECTOR_EDIT_MAX_OUTPUT_TOKENS: value }) as unknown as NodeJS.ProcessEnv;
    expect(resolveConnectorEditTokenCap("gemini", env("9999999"))).toBe(65_536);
    expect(resolveConnectorEditTokenCap("gemini", env("8000"))).toBe(8_000);
    expect(resolveConnectorEditTokenCap("gemini", env("nope"))).toBe(CONNECTOR_EDIT_MAX_OUTPUT_TOKENS);
    expect(resolveConnectorEditTokenCap("openai-compatible", env("9999999"))).toBe(
      CONNECTOR_EDIT_MIN_OUTPUT_TOKENS,
    );
    expect(computeEditOutputBudget({ planMaxTokens: FREE, readFileTokens: 1e9, cap: 20_000 })).toBe(20_000);
  });

  it("returns to the plan limit once no further edit is possible", async () => {
    const t = setup([
      { calls: [propose(update("src/app.ts", SMALL))], finish: "STOP" },
      { calls: [propose(update("README.md", "# New\n"))], finish: "STOP" },
    ]);
    await t.run();
    expect(t.proposals()).toHaveLength(2);
    expect(t.budgets[2]).toBe(FREE);
  });

  it("keeps the plan limit for chats without a repository", async () => {
    const t = setup([]);
    await t.run(false);
    expect(t.budgets).toEqual([FREE]);
  });

  it("tells the model when a file cannot be edited within the budget", async () => {
    const t = setup([], { ...TEST_ENV, CONNECTOR_EDIT_MAX_OUTPUT_TOKENS: "5000" });
    expect((await t.tool("github_read_file", { path: "src/big.ts" })).output.editNotice).toMatch(/too large/);
    expect((await t.tool("github_read_file", { path: "src/app.ts" })).output.editNotice).toBeUndefined();
  });
});

describe("incomplete edit generations", () => {
  const call = propose(update("src/app.ts", SMALL));
  it.each<[string, Round]>([
    ["MAX_TOKENS with a call", { calls: [call], finish: "MAX_TOKENS" }],
    ["MAX_TOKENS that lost its call", { text: "Updating the file.", finish: "MAX_TOKENS" }],
    ["MALFORMED_FUNCTION_CALL", { finish: "MALFORMED_FUNCTION_CALL" }],
    ["a stream cut before its finish reason", { calls: [call] }],
    ["an unknown finish reason", { calls: [call], finish: "OTHER" }],
  ])("rejects %s without saving anything", async (_name, round) => {
    // The earlier clean round must not vouch for the broken one.
    const t = setup([{ calls: [read("src/app.ts")], finish: "STOP" }, round]);
    const events = await t.run();
    expect(last(events)).toMatchObject({ type: "error", code: "EDIT_INCOMPLETE" });
    expect(events.some((e) => e.type === "tool_result" && e.data)).toBe(false);
    expect(t.proposals()).toHaveLength(0);
    expect(t.gh.writeCalls()).toHaveLength(0);
  });

  it("sanitizes a provider failure in the middle of an edit", async () => {
    const t = setup([{ calls: [call], throws: true }]);
    const events = await t.run();
    expect(last(events)).toMatchObject({ type: "error", code: "UPSTREAM_ERROR" });
    expect(JSON.stringify(events)).not.toContain("internal-host-9");
    expect(t.proposals()).toHaveLength(0);
  });

  it("explains the failure in Arabic too", async () => {
    const t = setup([{ calls: [call], finish: "MAX_TOKENS" }]);
    expect(last(await t.run(true, "ar"))).toMatchObject({ message: expect.stringMatching(/غير مكتمل/) });
  });

  it("still reports a long truncated text answer as truncated, not as a failed edit", async () => {
    const t = setup([{ text: "word ".repeat(5_000), finish: "MAX_TOKENS" }]);
    expect(last(await t.run())).toMatchObject({ type: "done", finishReason: "MAX_TOKENS" });
  });
});

describe("incomplete proposal content", () => {
  const good = { ...update("src/app.ts", SMALL) };
  it.each<[string, Record<string, unknown>[]]>([
    ["empty content", [update("src/app.ts", "")]],
    ["whitespace content", [update("src/app.ts", " \n ")]],
    ["an empty new file", [{ path: "new.ts", action: "create", content: "" }]],
    ["missing content", [update("src/app.ts")]],
    ["no files", []],
    ["invalid structure", [{ path: "src/app.ts", action: "rename", content: "x" }]],
    ["one bad file in several", [good, update("README.md", "")]],
    ["a placeholder in one file", [good, update("src/big.ts", 'const x = 1;\n// ... rest of the file unchanged\n')]],
  ])("rejects %s and saves nothing", async (_name, files) => {
    const t = setup([]);
    const result = await t.tool("github_propose_edit", { title: "Edit", files });
    expect(result.ok).toBe(false);
    expect(result.uiPayload).toBeUndefined();
    expect(t.proposals()).toHaveLength(0);
    expect(t.gh.writeCalls()).toHaveLength(0);
  });

  it("rejects a full rewrite of a file that was only partly read", async () => {
    const t = setup([]);
    const args = { title: "Edit", files: [update("src/big.ts", BIG_FILE.replace("value0", "x"))] };
    await t.tool("github_read_file", { path: "src/big.ts", startLine: 1, endLine: 50 });
    expect(await t.tool("github_propose_edit", args)).toMatchObject({ errorCode: "CONNECTOR_EDIT_INCOMPLETE" });
    await t.tool("github_read_file", { path: "src/big.ts", startLine: 51 });
    expect((await t.tool("github_propose_edit", args)).ok).toBe(true);
  });

  it("detects placeholders but not ordinary comments or lines already in the file", () => {
    for (const line of ["// ... existing code ...", "# … rest unchanged", "<!-- rest of the file unchanged -->", "/* ...remaining */"]) {
      expect(findElidedLine(`a\n${line}\nb`, null)).toBe(line);
      expect(findElidedLine(`a\n${line}\nb`, `x\n${line}`)).toBeNull();
    }
    for (const line of ["// the rest of the code handles errors", "const all = [...rest];", "// loading..."]) {
      expect(findElidedLine(line, null)).toBeNull();
    }
  });

  it("only accepts diffs that show a real, consistent change", () => {
    const diff = buildUnifiedDiff({ path: "a", action: "update", oldContent: "1\n", newContent: "2\n" });
    expect(isReviewableDiff(diff, "update", "1\n")).toBe(true);
    expect(isReviewableDiff({ ...diff, additions: 5 }, "update", "1\n")).toBe(false);
    expect(isReviewableDiff({ ...diff, diff: "garbage" }, "update", "1\n")).toBe(false);
    const same = buildUnifiedDiff({ path: "a", action: "update", oldContent: "1\n", newContent: "1\n" });
    expect(isReviewableDiff(same, "update", "1\n")).toBe(false);
    const emptied = buildUnifiedDiff({ path: "a", action: "delete", oldContent: "", newContent: null });
    expect(isReviewableDiff(emptied, "delete", "")).toBe(true);
  });
});
