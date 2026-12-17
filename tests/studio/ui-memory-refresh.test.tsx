// @vitest-environment jsdom
import "../connectors/ui-matchers";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StudioWorkspace } from "@/components/studio/studio-workspace";
import { dictionaries, type Locale } from "@/config/i18n";
import { encodeChatSseEvent, type ChatSseEvent } from "@/lib/chat/sse";
import type { StudioTimelineEntry } from "@/lib/studio/projects";

import { renderWithLocale } from "../connectors/ui-helpers";

const en = dictionaries.en.studio;
const ar = dictionaries.ar.studio;
const PROJECT_ID = "6f1d0c52-1e8a-4c1e-9d6a-2b9f0c7e4a11";
const NOW = "2026-01-01T00:00:00.000Z";

const doc = (marker: string) =>
  `<!DOCTYPE html>\n<html><head><title>${marker}</title></head><body><h1>${marker}</h1></body></html>`;
const codeReply = (marker: string) => `Built ${marker}.\n\n\`\`\`html\n${doc(marker)}\n\`\`\``;

interface ChatBody {
  readonly conversationId?: string;
  readonly messages: { role: string; content: string }[];
  readonly projectMode: boolean;
}

let chatBodies: ChatBody[] = [];
let replies: string[] = [];
let patches: { timeline?: StudioTimelineEntry[] }[] = [];
let versionCount = 0;
let storedProject: Record<string, unknown> | null = null;
let storedVersions: Record<string, unknown>[] = [];
let holdChat: { release: () => void } | null = null;

function sse(events: readonly ChatSseEvent[], gate?: Promise<void>) {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const [meta, ...rest] = events;
      if (meta) controller.enqueue(enc.encode(encodeChatSseEvent(meta)));
      if (gate) await gate;
      for (const event of rest) controller.enqueue(enc.encode(encodeChatSseEvent(event)));
      controller.close();
    },
  });
}

const projectDto = (timeline: StudioTimelineEntry[] = []) => ({
  id: PROJECT_ID,
  title: "Todo",
  model: "gemini-3.5-flash-lite",
  latestVersionNumber: versionCount,
  sessionNumber: 1,
  createdAt: NOW,
  updatedAt: NOW,
  activeConversationId: null,
  timeline,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function stubNetwork() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (url.pathname === "/api/chat") {
        chatBodies.push(body as unknown as ChatBody);
        const text = replies.shift() ?? "Okay.";
        let gate: Promise<void> | undefined;
        if (holdChat === null && text === "__HOLD__") {
          gate = new Promise<void>((resolve) => {
            holdChat = { release: resolve };
          });
        }
        const events: ChatSseEvent[] = [
          { type: "meta", conversationId: "c0a8f3e2-0000-4000-8000-000000000001", title: "T", userMessageId: "u", model: "gemini-3.5-flash-lite" },
          { type: "delta", text: text === "__HOLD__" ? codeReply("HELD") : text },
          { type: "done", assistantMessageId: "a", finishReason: "STOP" },
        ];
        return new Response(sse(events, gate), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (method === "GET" && url.pathname === "/api/studio/projects") return json({ projects: [] });
      if (method === "GET" && url.pathname === `/api/studio/projects/${PROJECT_ID}`) {
        return storedProject ? json({ project: storedProject, versions: storedVersions }) : json({}, 404);
      }
      if (method === "POST" && (url.pathname === "/api/studio/projects" || url.pathname.endsWith("/versions"))) {
        versionCount += 1;
        const v = (body.version ?? body) as Record<string, unknown>;
        return json({
          project: projectDto(),
          version: { id: `srv-${versionCount}`, versionNumber: versionCount, promptSummary: "", code: v.code, lineCount: 1, sessionNumber: 1, timeline: [], createdAt: NOW },
        });
      }
      if (method === "PATCH" && url.pathname === `/api/studio/projects/${PROJECT_ID}`) {
        patches.push(body as { timeline?: StudioTimelineEntry[] });
        return json({ project: projectDto(body.timeline as StudioTimelineEntry[]) });
      }
      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    }),
  );
}

async function mount(locale: Locale = "en") {
  await renderWithLocale(<StudioWorkspace />, locale);
}

const labelsFor = (locale: Locale) => (locale === "ar" ? ar : en);

async function launch(prompt: string, reply: string, locale: Locale = "en") {
  replies.push(reply);
  const box = await screen.findByLabelText(labelsFor(locale).promptPlaceholder);
  await act(async () => {
    fireEvent.change(box, { target: { value: prompt } });
    fireEvent.submit(box.closest("form")!);
  });
  await waitFor(() => expect(chatBodies.length).toBeGreaterThan(0));
}

async function followUp(prompt: string, reply: string, locale: Locale = "en") {
  const before = chatBodies.length;
  replies.push(reply);
  const box = await screen.findByLabelText(labelsFor(locale).followUpPlaceholder);
  await waitFor(() => expect(screen.getByRole("button", { name: labelsFor(locale).send })).toBeInTheDocument());
  await act(async () => {
    fireEvent.change(box, { target: { value: prompt } });
    fireEvent.submit(box.closest("form")!);
  });
  await waitFor(() => expect(chatBodies.length).toBe(before + 1));
  await waitFor(() => expect(screen.getByRole("button", { name: labelsFor(locale).send })).toBeInTheDocument());
}

const refreshButton = () => screen.getByTestId("studio-memory-refresh");

async function refreshMemory(summary?: string, locale: Locale = "en") {
  await waitFor(() => expect(refreshButton()).toBeEnabled());
  await act(async () => {
    fireEvent.click(refreshButton());
  });
  const dialog = screen.getByRole("dialog");
  if (summary !== undefined) {
    fireEvent.change(within(dialog).getByLabelText(labelsFor(locale).memoryRefreshNoteLabel), {
      target: { value: summary },
    });
  }
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: labelsFor(locale).memoryRefreshConfirm }));
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

const lastChat = () => chatBodies[chatBodies.length - 1]!;
const lastPayloadText = () => JSON.stringify(lastChat().messages);
const previewDoc = () => document.querySelector("iframe")?.getAttribute("srcdoc") ?? "";

beforeEach(() => {
  chatBodies = [];
  replies = [];
  patches = [];
  versionCount = 0;
  storedProject = null;
  storedVersions = [];
  holdChat = null;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/studio");
  stubNetwork();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Studio Memory Refresh", () => {
  it("is disabled until code exists and while streaming", async () => {
    await mount();
    replies.push("__HOLD__");
    const box = await screen.findByLabelText(en.promptPlaceholder);
    await act(async () => {
      fireEvent.change(box, { target: { value: "Build a todo app" } });
      fireEvent.submit(box.closest("form")!);
    });
    await waitFor(() => expect(holdChat).not.toBeNull());
    expect(refreshButton()).toBeDisabled();
    await act(async () => {
      holdChat?.release();
    });
    await waitFor(() => expect(refreshButton()).toBeEnabled());
  });

  it("stays disabled when the reply has no code", async () => {
    await mount();
    await launch("hello", "Just prose, no code.");
    await waitFor(() => expect(screen.getByRole("button", { name: en.send })).toBeInTheDocument());
    expect(refreshButton()).toBeDisabled();
  });

  it("creates checkpoints, keeps the preview, and slices the outgoing payload", async () => {
    await mount();
    await launch("ORIGINAL_GOAL todo app", codeReply("V1"));
    await followUp("OLD_EDIT add filters", codeReply("V2"));
    await waitFor(() => expect(previewDoc()).toContain("<h1>V2</h1>"));
    const historyBefore = screen.getAllByText(/OLD_EDIT/).length;

    // Confirmation dialog reassures the code/preview are kept; cancel is a no-op.
    await act(async () => {
      fireEvent.click(refreshButton());
    });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByTestId("studio-memory-safe")).toHaveTextContent(en.memoryRefreshSafe);
    expect(dialog).toHaveTextContent("v2");
    const note = within(dialog).getByLabelText(en.memoryRefreshNoteLabel) as HTMLTextAreaElement;
    expect(note.value).toContain("Goal: ORIGINAL_GOAL todo app");
    await act(async () => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("studio-memory-divider")).toBeNull();

    await refreshMemory("Keep the todo layout");
    const divider = screen.getByTestId("studio-memory-divider");
    expect(divider).toHaveTextContent(en.memoryRefreshDivider);
    expect(divider).toHaveTextContent("v2");
    expect(divider).toHaveTextContent("Keep the todo layout");
    // Preview + older history untouched.
    expect(previewDoc()).toContain("<h1>V2</h1>");
    expect(screen.getAllByText(/OLD_EDIT/).length).toBe(historyBefore);
    // Persisted to the project timeline (no schema change).
    await waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0]?.timeline?.at(-1)).toEqual({ type: "checkpoint", versionNumber: 2, summary: "Keep the todo layout" });

    await followUp("NEW_EDIT make it blue", codeReply("V3"));
    let sent = lastPayloadText();
    expect(sent).not.toContain("ORIGINAL_GOAL");
    expect(sent).not.toContain("OLD_EDIT");
    expect(sent).not.toContain("<h1>V1</h1>");
    expect(lastChat().messages[0]?.content).toContain("Keep the todo layout");
    expect(sent).toContain("<h1>V2</h1>");
    expect(lastChat().messages.at(-1)).toEqual({ role: "user", content: "NEW_EDIT make it blue" });
    expect(lastChat().projectMode).toBe(true);

    // Second consecutive checkpoint (auto summary): slices again from v3.
    await waitFor(() => expect(previewDoc()).toContain("<h1>V3</h1>"));
    await refreshMemory();
    expect(screen.getAllByTestId("studio-memory-divider")).toHaveLength(2);
    await followUp("NEWER_EDIT add footer", codeReply("V4"));
    sent = lastPayloadText();
    // The turn itself is dropped (the auto-summary may still mention it).
    expect(lastChat().messages.some((m) => m.content === "NEW_EDIT make it blue")).toBe(false);
    expect(lastChat().messages[0]?.content).toContain("Recent edits:");
    expect(sent).not.toContain("<h1>V2</h1>");
    expect(sent).toContain("<h1>V3</h1>");
    expect(lastChat().messages[0]?.content).toContain("checkpoint v3");
    expect(lastChat().messages.at(-1)?.content).toBe("NEWER_EDIT add footer");
  });

  it("keeps post-checkpoint turns in the payload", async () => {
    await mount();
    await launch("ORIGINAL_GOAL app", codeReply("V1"));
    await refreshMemory("S");
    await followUp("AFTER_ONE", "Sure, noted.");
    await followUp("AFTER_TWO", "Okay.");
    const sent = lastPayloadText();
    expect(sent).not.toContain("ORIGINAL_GOAL");
    expect(sent).toContain("AFTER_ONE");
    expect(sent).toContain("Sure, noted.");
    expect(sent).toContain("<h1>V1</h1>");
  });

  it("restores checkpoints on reload and slices from the last one", async () => {
    versionCount = 2;
    storedProject = projectDto([
      { type: "user", text: "ORIGINAL_GOAL app" },
      { type: "assistant", text: "Built V1.", versionNumber: 1 },
      { type: "user", text: "OLD_EDIT" },
      { type: "assistant", text: "Built V2.", versionNumber: 2 },
      { type: "checkpoint", versionNumber: 2, summary: "Persisted summary" },
    ]);
    storedVersions = [1, 2].map((n) => ({
      id: `srv-${n}`, versionNumber: n, promptSummary: "", code: doc(`V${n}`), lineCount: 1, sessionNumber: 1, timeline: [], createdAt: NOW,
    }));
    window.history.replaceState(null, "", `/studio?project=${PROJECT_ID}`);
    await mount();
    await waitFor(() => expect(screen.getByTestId("studio-memory-divider")).toHaveTextContent("Persisted summary"));
    expect(screen.getAllByText(/OLD_EDIT/).length).toBeGreaterThan(0);

    await followUp("RELOADED_EDIT", codeReply("V3"));
    const sent = lastPayloadText();
    expect(sent).not.toContain("ORIGINAL_GOAL");
    expect(sent).not.toContain("OLD_EDIT");
    expect(sent).toContain("Persisted summary");
    expect(sent).toContain("<h1>V2</h1>");
    expect(lastChat().conversationId).toBeUndefined();
  });

  it("suggests a refresh at 10 messages and can be dismissed", async () => {
    await mount();
    await launch("ORIGINAL_GOAL app", codeReply("V1"));
    for (let i = 0; i < 3; i += 1) await followUp(`edit ${i}`, "Okay.");
    expect(screen.queryByTestId("studio-memory-suggestion")).toBeNull();
    await followUp("edit 3", "Okay.");
    const banner = await screen.findByTestId("studio-memory-suggestion");
    expect(banner).toHaveTextContent(en.memoryRefreshSuggest);
    await act(async () => {
      fireEvent.click(within(banner).getByRole("button", { name: en.memoryRefreshDismiss }));
    });
    expect(screen.queryByTestId("studio-memory-suggestion")).toBeNull();
  });

  it("renders Arabic labels in an RTL layout", async () => {
    await mount("ar");
    expect(document.documentElement.dir).toBe("rtl");
    await launch("ابنِ تطبيق مهام", codeReply("V1"), "ar");
    await waitFor(() => expect(refreshButton()).toBeEnabled());
    expect(refreshButton()).toHaveAttribute("aria-label", "تجديد الذاكرة");
    await act(async () => {
      fireEvent.click(refreshButton());
    });
    expect(screen.getByTestId("studio-memory-safe")).toHaveTextContent(ar.memoryRefreshSafe);
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: ar.memoryRefreshConfirm }));
    });
    expect(screen.getByTestId("studio-memory-divider")).toHaveTextContent(
      "تم تجديد الذاكرة بناءً على آخر نسخة من الكود",
    );
  });

  it("leaves the classic payload unchanged when no checkpoint exists", async () => {
    await mount();
    await launch("ORIGINAL_GOAL app", codeReply("V1"));
    await followUp("SECOND", "Okay.");
    const msgs = lastChat().messages;
    expect(msgs[0]).toEqual({ role: "user", content: "ORIGINAL_GOAL app" });
    expect(JSON.stringify(msgs)).not.toContain("Memory refreshed");
    expect(msgs.at(-1)).toEqual({ role: "user", content: "SECOND" });
    expect(patches).toHaveLength(0);
  });
});

describe("Studio Memory Refresh suggestion sizing", () => {
  it("does not suggest a refresh just because one build is large", async () => {
    await mount();
    const big = `Built.\n\n\`\`\`html\n<!DOCTYPE html>\n<html><body>${"x".repeat(40_000)}</body></html>\n\`\`\``;
    await launch("ORIGINAL_GOAL app", big);
    await waitFor(() => expect(refreshButton()).toBeEnabled());
    expect(screen.queryByTestId("studio-memory-suggestion")).toBeNull();
  });
});
