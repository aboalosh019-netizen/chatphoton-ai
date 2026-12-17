import { describe, expect, it } from "vitest";

import { composeStudioReply } from "@/components/studio/studio-code-extractor";
import {
  MAX_CHECKPOINT_SUMMARY_CHARS,
  MEMORY_SUGGEST_CHAR_THRESHOLD,
  MEMORY_SUGGEST_MESSAGE_THRESHOLD,
  activeBoundaryIndex,
  buildAutoSummary,
  buildCheckpointHistory,
  countTurnsSinceBoundary,
  findLastCheckpointIndex,
  normalizeCheckpointSummary,
  resolveCheckpointVersion,
  shouldSuggestMemoryRefresh,
  type MemoryCheckpoint,
} from "@/components/studio/studio-memory";
import {
  restoreProject,
  serializeTimeline,
  type SyncMessage,
} from "@/components/studio/studio-project-sync";
import { MESSAGE_CHAR_BUDGET, type HistorySourceMessage } from "@/components/studio/studio-versions";
import { normalizeTimeline, type StudioProjectDetail } from "@/lib/studio/projects";
import { MAX_CHAT_HISTORY_MESSAGES, MAX_CHAT_TOTAL_CHARS } from "@/lib/validation/chat";
import { updateStudioProjectSchema } from "@/lib/validation/studio-projects";

const html = (marker: string) =>
  `<!DOCTYPE html>\n<html><head><title>${marker}</title></head><body><p>${marker}</p></body></html>`;

const user = (id: string, content: string): HistorySourceMessage => ({ id, role: "user", content, status: "done" });
const build = (id: string, marker: string): HistorySourceMessage => ({
  id,
  role: "assistant",
  content: composeStudioReply(`Built ${marker}.`, html(marker), true),
  status: "done",
});

const checkpoint = (overrides: Partial<MemoryCheckpoint> = {}): MemoryCheckpoint => ({
  versionId: "a2",
  versionNumber: 2,
  summary: "Goal: todo app · Recent edits: dark mode",
  ...overrides,
});

describe("Memory Refresh summary helpers", () => {
  it("builds a deterministic auto-summary from the goal and recent edits", () => {
    const turns = [
      { role: "user", content: "Build a   todo app" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "add dark mode" },
      { role: "user", content: "add filters" },
    ];
    const a = buildAutoSummary(turns);
    expect(a).toBe("Goal: Build a todo app · Recent edits: add dark mode; add filters");
    expect(buildAutoSummary(turns)).toBe(a);
    expect(buildAutoSummary([])).toBe("");
  });

  it("normalizes summaries: strips code blobs, flattens whitespace and caps length", () => {
    expect(normalizeCheckpointSummary("Keep header\n\n```html\n<p>x</p>\n```\n  sticky")).toBe("Keep header sticky");
    const long = normalizeCheckpointSummary("word ".repeat(400));
    expect(long.length).toBeLessThanOrEqual(MAX_CHECKPOINT_SUMMARY_CHARS);
  });
});

describe("checkpoint boundaries and suggestion", () => {
  const msgs = [
    { role: "user" },
    { role: "assistant" },
    { role: "checkpoint" },
    { role: "user" },
    { role: "assistant" },
    { role: "checkpoint" },
    { role: "user" },
  ];

  it("finds the latest checkpoint and counts turns after it", () => {
    expect(findLastCheckpointIndex(msgs)).toBe(5);
    expect(findLastCheckpointIndex([{ role: "user" }])).toBe(-1);
    expect(activeBoundaryIndex(msgs, 0)).toBe(5);
    expect(activeBoundaryIndex(msgs, 6)).toBe(6);
    expect(countTurnsSinceBoundary(msgs, 0)).toBe(1);
  });

  it("suggests a refresh at the message or size threshold only", () => {
    expect(shouldSuggestMemoryRefresh({ turnCount: MEMORY_SUGGEST_MESSAGE_THRESHOLD - 1, estimatedChars: 0 })).toBe(false);
    expect(shouldSuggestMemoryRefresh({ turnCount: MEMORY_SUGGEST_MESSAGE_THRESHOLD, estimatedChars: 0 })).toBe(true);
    expect(shouldSuggestMemoryRefresh({ turnCount: 2, estimatedChars: MEMORY_SUGGEST_CHAR_THRESHOLD })).toBe(true);
  });

  it("resolves the snapshot version by id, else by nearest number", () => {
    const versions = [
      { id: "a1", versionNumber: 1, code: "one" },
      { id: "a3", versionNumber: 3, code: "three" },
    ];
    expect(resolveCheckpointVersion(checkpoint({ versionId: "a3", versionNumber: 9 }), versions)?.code).toBe("three");
    expect(resolveCheckpointVersion(checkpoint({ versionId: null, versionNumber: 2 }), versions)?.code).toBe("one");
    expect(resolveCheckpointVersion(checkpoint({ versionId: null, versionNumber: 0 }), versions)).toBeNull();
  });
});

describe("buildCheckpointHistory (outgoing /api/chat slicing)", () => {
  it("sends summary + snapshot code + post-checkpoint turns, starting with a user turn", () => {
    const payload = buildCheckpointHistory({
      checkpoint: checkpoint(),
      code: html("SNAPSHOT_V2"),
      postTurns: [user("u3", "make the title red")],
      baseMessageId: "a2",
    });
    expect(payload.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(payload[0]?.content).toContain("Memory refreshed · checkpoint v2");
    expect(payload[0]?.content).toContain("Goal: todo app · Recent edits: dark mode");
    expect(payload[1]?.content).toContain("SNAPSHOT_V2");
    expect(payload[2]?.content).toBe("make the title red");
  });

  it("keeps the snapshot as the only code when it is the edited base", () => {
    const payload = buildCheckpointHistory({
      checkpoint: checkpoint(),
      code: html("SNAPSHOT_V2"),
      postTurns: [user("u3", "tweak"), build("a3", "POST_V3"), user("u4", "edit v2 again")],
      baseMessageId: "a2",
    });
    const text = JSON.stringify(payload);
    expect(text).toContain("SNAPSHOT_V2");
    expect(text).not.toContain("<p>POST_V3</p>");
    expect(text).toContain("Built POST_V3.");
  });

  it("carries the newer post-checkpoint build in full and reduces the snapshot to a note", () => {
    const payload = buildCheckpointHistory({
      checkpoint: checkpoint(),
      code: html("SNAPSHOT_V2"),
      postTurns: [user("u3", "tweak"), build("a3", "POST_V3"), user("u4", "next")],
      baseMessageId: "a3",
    });
    const text = JSON.stringify(payload);
    expect(text).not.toContain("<p>SNAPSHOT_V2</p>");
    expect(text).toContain("superseded by a later version");
    expect(text).toContain("<p>POST_V3</p>");
    expect(payload.at(-1)?.content).toBe("next");
  });

  it("splits a large snapshot and stays within request limits", () => {
    const big = `<!DOCTYPE html><html><body>${"x".repeat(MESSAGE_CHAR_BUDGET * 2)}</body></html>`;
    const many = Array.from({ length: 60 }, (_, i) =>
      i % 2 === 0 ? user(`u${i}`, `edit ${i}`) : build(`a${i}`, `B${i}`),
    );
    const payload = buildCheckpointHistory({
      checkpoint: checkpoint(),
      code: big,
      postTurns: [...many, user("last", "final edit")],
      baseMessageId: "a2",
    });
    expect(payload.length).toBeLessThanOrEqual(MAX_CHAT_HISTORY_MESSAGES);
    expect(payload.reduce((s, m) => s + m.content.length, 0)).toBeLessThanOrEqual(MAX_CHAT_TOTAL_CHARS);
    expect(payload.every((m) => m.content.length <= MESSAGE_CHAR_BUDGET + 64)).toBe(true);
    expect(payload.filter((m) => m.content.includes("concatenate all parts")).length).toBeGreaterThan(1);
    expect(payload.at(-1)?.content).toBe("final edit");
  });

  it("falls back to a summary-only preamble when the snapshot code is missing", () => {
    const payload = buildCheckpointHistory({
      checkpoint: checkpoint({ versionId: null, summary: "" }),
      code: null,
      postTurns: [user("u1", "go")],
      baseMessageId: null,
    });
    expect(payload[0]?.content).toContain("Project summary: (not provided)");
    expect(payload.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });
});

describe("checkpoint persistence (timeline JSON, no schema change)", () => {
  const versions = [
    { id: "a1", versionNumber: 1 },
    { id: "a2", versionNumber: 4 },
  ];
  const messages: SyncMessage[] = [
    { id: "u1", role: "user", content: "Build a todo app", status: "done" },
    { id: "a1", role: "assistant", content: composeStudioReply("v1", html("V1"), true), status: "done" },
    { id: "c1", role: "checkpoint", content: "", status: "done", checkpoint: { versionId: "a1", versionNumber: 1, summary: "first" } },
    { id: "u2", role: "user", content: "dark mode", status: "done" },
    { id: "a2", role: "assistant", content: composeStudioReply("v2", html("V2"), true), status: "done" },
    // Server renumbered a2 to 4 after the checkpoint was created as v2.
    { id: "c2", role: "checkpoint", content: "", status: "done", checkpoint: { versionId: "a2", versionNumber: 2, summary: "second" } },
  ];

  it("serializes every checkpoint with the server-adopted version number", () => {
    const timeline = serializeTimeline(messages, versions);
    expect(timeline.filter((e) => e.type === "checkpoint")).toEqual([
      { type: "checkpoint", versionNumber: 1, summary: "first" },
      { type: "checkpoint", versionNumber: 4, summary: "second" },
    ]);
  });

  it("accepts checkpoint entries in the PATCH schema and strips code from summaries", () => {
    const parsed = updateStudioProjectSchema.parse({
      timeline: [{ type: "checkpoint", versionNumber: 3, summary: "Keep it\n```html\n<b>x</b>\n```" }],
    });
    expect(parsed.timeline).toEqual([{ type: "checkpoint", versionNumber: 3, summary: "Keep it" }]);
    expect(updateStudioProjectSchema.safeParse({ timeline: [{ type: "checkpoint", versionNumber: 0 }] }).success).toBe(false);
    expect(normalizeTimeline([{ type: "user", text: "hi" }])).toEqual([{ type: "user", text: "hi" }]);
  });

  it("restores checkpoints on reload and resumes from the last one without a live conversation", () => {
    const project: StudioProjectDetail = {
      id: "p1",
      title: "Todo",
      model: "gemini-3.5-flash-lite",
      latestVersionNumber: 4,
      sessionNumber: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      activeConversationId: null,
      timeline: serializeTimeline(messages, versions),
    };
    const dto = (id: string, n: number, code: string) => ({
      id,
      versionNumber: n,
      promptSummary: "",
      code,
      lineCount: 1,
      sessionNumber: 1,
      timeline: [],
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    let n = 0;
    const restored = restoreProject(project, [dto("a1", 1, html("V1")), dto("a2", 4, html("V2"))], () => `id${n++}`);
    const cps = restored.messages.filter((m) => m.role === "checkpoint");
    expect(cps.map((m) => m.checkpoint)).toEqual([
      { versionId: "a1", versionNumber: 1, summary: "first" },
      { versionId: "a2", versionNumber: 4, summary: "second" },
    ]);
    expect(restored.messages[restored.session.segmentStartIndex]?.role).toBe("checkpoint");
    expect(restored.session.segmentStartIndex).toBe(restored.messages.length - 1);
  });
});
