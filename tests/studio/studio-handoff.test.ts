import { describe, expect, it } from "vitest";

import {
  HANDOFF_CHAR_THRESHOLD,
  HANDOFF_TURN_THRESHOLD,
  INITIAL_SESSION_STATE,
  buildHandoffPayload,
  decideHandoff,
  isContextLimitError,
  planHandoff,
  prependBrief,
  queueHandoff,
  shouldAutoHandoff,
} from "@/components/studio/studio-handoff";
import { createVersion, type StudioVersion } from "@/components/studio/studio-versions";
import { chatRequestSchema, MAX_CHAT_MESSAGE_CHARS } from "@/lib/validation/chat";

const VALID_MODEL = "gemini-3.5-flash-lite";
const doc = (body: string) => `<!DOCTYPE html>\n<html><head><title>App</title></head><body>${body}</body></html>`;

const isValidNewConversation = (messages: unknown) =>
  chatRequestSchema.safeParse({ model: VALID_MODEL, messages, projectMode: true }).success;

const joinedCode = (payload: { role: string; content: string }[]) =>
  payload
    .filter((m) => m.role === "assistant")
    .map((m) => /```html\n([\s\S]*)\n```$/.exec(m.content)?.[1] ?? "")
    .join("");

const baseInput = {
  originalGoal: "Build a todo app with dark mode",
  recentEdits: ["make it blue"],
  activeVersionCode: doc("<main>v6</main>"),
  activeVersionNumber: 6,
  nextPrompt: "Add a search bar",
  sessionNumber: 2,
};

describe("shouldAutoHandoff", () => {
  it("triggers on the turn-count threshold", () => {
    expect(shouldAutoHandoff({ segmentTurnCount: HANDOFF_TURN_THRESHOLD - 1, estimatedHistoryChars: 0 })).toBe(false);
    expect(shouldAutoHandoff({ segmentTurnCount: HANDOFF_TURN_THRESHOLD, estimatedHistoryChars: 0 })).toBe(true);
  });

  it("triggers on the character threshold", () => {
    expect(shouldAutoHandoff({ segmentTurnCount: 1, estimatedHistoryChars: HANDOFF_CHAR_THRESHOLD - 1 })).toBe(false);
    expect(shouldAutoHandoff({ segmentTurnCount: 1, estimatedHistoryChars: HANDOFF_CHAR_THRESHOLD })).toBe(true);
  });

  it("decides manual / carry / auto only once a version exists", () => {
    const base = { hasVersion: true, handoffQueued: false, baseInSegment: true, segmentTurnCount: 1, estimatedHistoryChars: 10 };
    expect(decideHandoff(base)).toBe("none");
    expect(decideHandoff({ ...base, handoffQueued: true })).toBe("manual");
    expect(decideHandoff({ ...base, baseInSegment: false })).toBe("carry");
    expect(decideHandoff({ ...base, segmentTurnCount: 6 })).toBe("auto");
    expect(decideHandoff({ ...base, hasVersion: false, handoffQueued: true })).toBe("none");
  });
});

describe("buildHandoffPayload", () => {
  it("carries the exact active code, brief and request in a valid new-conversation payload", () => {
    const payload = buildHandoffPayload(baseInput);
    expect(joinedCode(payload)).toBe(baseInput.activeVersionCode);
    const last = payload[payload.length - 1]!;
    expect(last.role).toBe("user");
    expect(last.content).toContain("Build a todo app with dark mode");
    expect(last.content).toContain("- make it blue");
    expect(last.content).toContain("Add a search bar");
    expect(last.content).toContain("v6");
    expect(isValidNewConversation(payload)).toBe(true);
  });

  it("caps recent edits to the last 5", () => {
    const edits = Array.from({ length: 9 }, (_, i) => `edit number ${i + 1}`);
    const last = buildHandoffPayload({ ...baseInput, recentEdits: edits }).at(-1)!.content;
    expect(last).not.toContain("edit number 4");
    for (let i = 5; i <= 9; i += 1) expect(last).toContain(`- edit number ${i}`);
    expect(last.match(/^- /gm)).toHaveLength(5);
  });

  it("splits huge code across parts that rejoin exactly and still validate", () => {
    const code = doc("x".repeat(90_000));
    const payload = buildHandoffPayload({ ...baseInput, activeVersionCode: code, originalGoal: "g".repeat(50_000), nextPrompt: "p".repeat(40_000) });
    expect(joinedCode(payload)).toBe(code);
    expect(payload.every((m) => m.content.length <= MAX_CHAT_MESSAGE_CHARS)).toBe(true);
    expect(payload.filter((m) => m.role === "assistant").length).toBeGreaterThan(1);
    expect(isValidNewConversation(payload)).toBe(true);
  });
});

describe("planHandoff", () => {
  const bloated = `Here is v1\n\n\`\`\`html\n${doc("OLD-BLOATED-" + "y".repeat(20_000))}\n\`\`\``;
  const timeline = [
    { role: "user", content: "Build a landing page" },
    { role: "assistant", content: bloated },
    ...Array.from({ length: 7 }, (_, i) => [
      { role: "user", content: `tweak ${i + 1}` },
      { role: "assistant", content: bloated },
    ]).flat(),
  ];
  let versions: StudioVersion[] = [];
  for (let i = 0; i < 6; i += 1) {
    versions = [...versions, createVersion(versions, { id: `a${i}`, prompt: `p${i}`, code: doc(`v${i + 1}`), now: i })];
  }
  const active = versions[versions.length - 1]!;

  it("excludes old assistant turns and keeps the original goal + latest code", () => {
    const plan = planHandoff({ state: INITIAL_SESSION_STATE, timeline, baseVersion: active, nextPrompt: "go", segmentStartIndex: 16 });
    const all = plan.payload.map((m) => m.content).join("\n");
    expect(all).not.toContain("OLD-BLOATED");
    expect(all).toContain("Build a landing page");
    expect(joinedCode(plan.payload)).toBe(active.code);
    expect(isValidNewConversation(plan.payload)).toBe(true);
  });

  it("manual handoff increments sessionNumber without touching versions", () => {
    const queued = queueHandoff(INITIAL_SESSION_STATE);
    const snapshot = [...versions];
    const plan = planHandoff({ state: queued, timeline, baseVersion: active, nextPrompt: "go", segmentStartIndex: 16 });
    expect(plan.state.sessionNumber).toBe(2);
    expect(plan.state.handoffQueued).toBe(false);
    expect(plan.state.segmentStartIndex).toBe(16);
    expect(plan.marker).toEqual({ sessionNumber: 2, versionNumber: 6 });
    expect(versions).toEqual(snapshot);
    expect(versions).toHaveLength(6);
  });

  it("detects context/payload-too-large errors for the reactive handoff", () => {
    expect(isContextLimitError({ status: 413 })).toBe(true);
    expect(isContextLimitError({ status: 400, code: "VALIDATION_ERROR", message: "Total conversation text exceeds the request size limit." })).toBe(true);
    expect(isContextLimitError({ code: "UPSTREAM_ERROR", message: "Prompt is too long: maximum context length exceeded" })).toBe(true);
    expect(isContextLimitError({ status: 400, code: "UNKNOWN_MODEL", message: "Unsupported model." })).toBe(false);
    expect(isContextLimitError({ status: 500, message: "context length exceeded" })).toBe(false);
    expect(isContextLimitError({ code: "CONTEXT_LENGTH_EXCEEDED", message: "" })).toBe(true);
    expect(isContextLimitError({ message: "This model's maximum context is 128k" })).toBe(true);
    expect(isContextLimitError({ message: "Request has too many tokens" })).toBe(true);
    expect(isContextLimitError({ status: 400, message: "Payload too large" })).toBe(true);
  });

  it("never treats rate limits or generic errors as context limits", () => {
    expect(isContextLimitError({ status: 429, message: "maximum context length exceeded" })).toBe(false);
    expect(isContextLimitError({ code: "RATE_LIMITED", message: "Rate limit reached: too many tokens per minute" })).toBe(false);
    expect(isContextLimitError({ message: "Exceeded requests per day" })).toBe(false);
    expect(isContextLimitError({ status: 413, message: "rate limit exceeded" })).toBe(false);
    expect(isContextLimitError({ message: "Token quota exhausted" })).toBe(false);
    expect(isContextLimitError({ status: 400, message: "Field exceeds allowed value" })).toBe(false);
    expect(isContextLimitError({ code: "UPSTREAM_ERROR", message: "An unexpected error occurred while generating the response." })).toBe(false);
  });

  it("advances to sessionNumber + 1 on each handoff", () => {

    const second = planHandoff({ state: INITIAL_SESSION_STATE, timeline, baseVersion: active, nextPrompt: "a", segmentStartIndex: 4 }).state;
    const third = planHandoff({ state: second, timeline, baseVersion: active, nextPrompt: "b", segmentStartIndex: 9 });
    expect(third.state.sessionNumber).toBe(3);
    expect(third.marker.sessionNumber).toBe(3);
    expect(versions).toHaveLength(6);
  });

  it("replays the brief ahead of later turns within request limits", () => {
    const plan = planHandoff({ state: INITIAL_SESSION_STATE, timeline, baseVersion: active, nextPrompt: "go", segmentStartIndex: 16 });
    const history = prependBrief(
      [
        { role: "user", content: "go" },
        { role: "assistant", content: `\`\`\`html\n${active.code}\n\`\`\`` },
        { role: "user", content: "next" },
      ],
      plan.state.brief,
    );
    expect(history[0]?.content).toContain("Build a landing page");
    expect(history).toHaveLength(5);
    expect(isValidNewConversation(history)).toBe(true);
  });
});
