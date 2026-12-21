import { describe, expect, it } from "vitest";

import { extractStudioProject } from "@/components/studio/studio-code-extractor";
import {
  createStudioSaveQueue,
  restoreProject,
  restoreTimelineMessages,
  restoreVersionContext,
  serializeTimeline,
  serializeVersionTimeline,
  timelineUserTurns,
  type SaveJobOutcome,
  type StudioSaveState,
  type SyncMessage,
} from "@/components/studio/studio-project-sync";
import { keyFor } from "@/components/studio/studio-projects-api";
import type { StudioVersion } from "@/components/studio/studio-versions";
import type { StudioProjectDetail, StudioProjectVersionDto } from "@/lib/studio/projects";

const doc = (body: string) => `<!DOCTYPE html>\n<html><head><style>.a{}</style></head><body>${body}<script>go()</script></body></html>`;
const reply = (prose: string, body: string) => `${prose}\n\n\`\`\`html\n${doc(body)}\n\`\`\``;

let counter = 0;
const nextId = () => `id-${(counter += 1)}`;

const messages: SyncMessage[] = [
  { id: "u1", role: "user", content: "Build a todo app", status: "done" },
  { id: "a1", role: "assistant", content: reply("Here is your app.", "v1"), status: "done" },
  { id: "u2", role: "user", content: "Make it blue", status: "done" },
  { id: "a2", role: "assistant", content: reply("Now blue.", "v2"), status: "done" },
  { id: "h1", role: "handoff", content: "", status: "done", handoff: { sessionNumber: 2, versionNumber: 2 } },
  { id: "u3", role: "user", content: "Add dark mode", status: "done" },
  { id: "a3", role: "assistant", content: "", status: "error" },
];
const versionRefs = [
  { id: "a1", versionNumber: 1 },
  { id: "a2", versionNumber: 2 },
];

describe("serializeTimeline", () => {
  it("keeps prompts, assistant prose and dividers but strips all code blobs", () => {
    const timeline = serializeTimeline(messages, versionRefs);
    expect(timeline).toEqual([
      { type: "user", text: "Build a todo app" },
      { type: "assistant", text: "Here is your app.", versionNumber: 1 },
      { type: "user", text: "Make it blue" },
      { type: "assistant", text: "Now blue.", versionNumber: 2 },
      { type: "handoff", sessionNumber: 2, versionNumber: 2 },
      { type: "user", text: "Add dark mode" },
    ]);
    const json = JSON.stringify(timeline);
    for (const blob of ["<!DOCTYPE", "<html", "<script", "<style", "```"]) {
      expect(json).not.toContain(blob);
    }
  });

  it("snapshots a version's timeline up to the message that built it", () => {
    expect(serializeVersionTimeline(messages, versionRefs, "a1")).toEqual([
      { type: "user", text: "Build a todo app" },
      { type: "assistant", text: "Here is your app.", versionNumber: 1 },
    ]);
  });
});

const dto = (n: number, session: number, timeline: StudioProjectVersionDto["timeline"]): StudioProjectVersionDto => ({
  id: `srv-${n}`,
  versionNumber: n,
  promptSummary: `p${n}`,
  code: doc(`v${n}`),
  lineCount: 1,
  sessionNumber: session,
  timeline,
  createdAt: "2026-12-16T00:00:00.000Z",
});

const v1Timeline = [
  { type: "user", text: "Build a todo app" },
  { type: "assistant", text: "Here is your app.", versionNumber: 1 },
] as const;
const v2Timeline = [
  ...v1Timeline,
  { type: "user", text: "Make it blue" },
  { type: "assistant", text: "Now blue.", versionNumber: 2 },
  { type: "handoff", sessionNumber: 2, versionNumber: 2 },
  { type: "user", text: "Add dark mode" },
  { type: "assistant", text: "Dark mode added.", versionNumber: 3 },
] as const;

const project = (overrides: Partial<StudioProjectDetail> = {}): StudioProjectDetail => ({
  id: "p1",
  title: "Todo",
  model: "gemini-3.5-flash-lite",
  latestVersionNumber: 3,
  sessionNumber: 2,
  activeConversationId: "c0ffee00-0000-4000-8000-000000000000",
  timeline: [...v2Timeline],
  createdAt: "2026-12-16T00:00:00.000Z",
  updatedAt: "2026-12-16T00:00:00.000Z",
  ...overrides,
});

const versionDtos = [dto(3, 2, [...v2Timeline]), dto(1, 1, [...v1Timeline]), dto(2, 1, [...v1Timeline])];

describe("restoreProject", () => {
  it("restores the latest version, re-attaching code to linked assistant turns", () => {
    const restored = restoreProject(project(), versionDtos, nextId);
    expect(restored.versions.map((v) => v.versionNumber)).toEqual([1, 2, 3]);
    const latest = restored.messages.find((m) => m.id === "srv-3");
    expect(latest?.role).toBe("assistant");
    expect(extractStudioProject(latest!.content)?.html).toBe(doc("v3"));
    expect(restored.messages.filter((m) => m.role === "handoff")).toHaveLength(1);
    expect(restored.session.sessionNumber).toBe(2);
    // Live conversation: resume the current session after its divider.
    expect(restored.session.segmentStartIndex).toBe(4);
    expect(restored.conversationId).toBe("c0ffee00-0000-4000-8000-000000000000");
  });

  it("starts with an empty segment (clean carry handoff) without a live conversation", () => {
    const restored = restoreProject(project({ activeConversationId: null }), versionDtos, nextId);
    expect(restored.session.segmentStartIndex).toBe(restored.messages.length);
    expect(restored.conversationId).toBeNull();
  });

  it("always surfaces the latest build even with an empty timeline", () => {
    const restored = restoreProject(project({ timeline: [] }), [dto(1, 1, [])], nextId);
    expect(restored.messages).toHaveLength(1);
    expect(restored.messages[0]?.id).toBe("srv-1");
  });
});

describe("restoreVersionContext", () => {
  it("returns the exact code, timeline and session of an older version", () => {
    const { versions } = restoreProject(project(), versionDtos, nextId);
    const ctx = restoreVersionContext(versions, "srv-2");
    expect(ctx).toEqual({
      code: doc("v2"),
      timeline: [...v1Timeline],
      sessionNumber: 1,
      versionNumber: 2,
    });
    expect(timelineUserTurns(ctx!.timeline)).toEqual([{ role: "user", content: "Build a todo app" }]);
    expect(restoreVersionContext(versions, "missing")).toBeNull();
  });

  it("falls back to the provided session for in-memory versions", () => {
    const local: StudioVersion = {
      id: "x",
      versionNumber: 1,
      promptSummary: "p",
      code: "<html></html>",
      lineCount: 1,
      createdAt: 0,
    };
    expect(restoreVersionContext([local], "x", 4)?.sessionNumber).toBe(4);
  });

  it("restores messages for an older version timeline only", () => {
    const { versions } = restoreProject(project(), versionDtos, nextId);
    const msgs = restoreTimelineMessages(restoreVersionContext(versions, "srv-1")!.timeline, versions, nextId);
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(extractStudioProject(msgs[1]!.content)?.html).toBe(doc("v1"));
  });
});

describe("idempotency key reuse", () => {
  it("returns the same key for retries of one operation and new keys for others", () => {
    const store = new Map<string, string>();
    const first = keyFor(store, "version-a");
    expect(keyFor(store, "version-a")).toBe(first);
    expect(keyFor(store, "version-b")).not.toBe(first);
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
  });
});

describe("createStudioSaveQueue", () => {
  it("awaits in-flight and queued saves on flush without dropping them", async () => {
    const saved: string[] = [];
    const states: StudioSaveState[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const queue = createStudioSaveQueue<string>({
      onStateChange: (s) => states.push(s),
      run: async (job) => {
        if (job === "v1") await firstGate;
        saved.push(job);
        return "saved";
      },
    });

    queue.enqueue("v1");
    queue.enqueue("v2");
    expect(queue.hasPending()).toBe(true);

    const flushPromise = queue.flush();
    releaseFirst();
    await expect(flushPromise).resolves.toBe(true);
    expect(saved).toEqual(["v1", "v2"]);
    expect(queue.hasPending()).toBe(false);
    expect(states[states.length - 1]).toBe("saved");
  });

  it("preserves unsaved jobs on failure so retry succeeds with the same idempotency key", async () => {
    const store = new Map<string, string>();
    const seenKeys: string[] = [];
    let shouldFail = true;

    const queue = createStudioSaveQueue<{ id: string }>({
      maxAutoRetries: 1,
      schedule: (fn) => setTimeout(fn, 60_000),
      run: async (job): Promise<SaveJobOutcome> => {
        seenKeys.push(keyFor(store, job.id));
        if (shouldFail) return "retry";
        return "saved";
      },
    });

    queue.enqueue({ id: "ver-1" });
    await expect(queue.flush()).resolves.toBe(false);
    expect(queue.hasPending()).toBe(true);

    shouldFail = false;
    await expect(queue.flush({ forceRetry: true })).resolves.toBe(true);
    expect(queue.hasPending()).toBe(false);
    expect(seenKeys).toHaveLength(2);
    expect(seenKeys[0]).toBe(seenKeys[1]);
  });

  it("stops blocking navigation on 503 unavailable and supports explicit discard", async () => {
    const states: StudioSaveState[] = [];
    const queue = createStudioSaveQueue<string>({
      onStateChange: (s) => states.push(s),
      run: async () => "unavailable",
    });

    queue.enqueue("v1");
    await expect(queue.flush()).resolves.toBe(true);
    expect(queue.isUnavailable()).toBe(true);
    expect(queue.hasPending()).toBe(false);
    expect(states[states.length - 1]).toBe("unavailable");

    const queue2 = createStudioSaveQueue<string>({
      run: async () => "fatal",
    });
    queue2.enqueue("v2");
    await expect(queue2.flush()).resolves.toBe(false);
    expect(queue2.hasPending()).toBe(true);
    queue2.discard();
    expect(queue2.hasPending()).toBe(false);
  });
});
