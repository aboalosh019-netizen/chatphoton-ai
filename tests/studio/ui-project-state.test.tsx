// @vitest-environment jsdom
import "../connectors/ui-matchers";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StudioWorkspace } from "@/components/studio/studio-workspace";
import { dictionaries } from "@/config/i18n";
import { encodeChatSseEvent, type ChatSseEvent } from "@/lib/chat/sse";
import { chatRequestSchema, studioContinueRequestSchema } from "@/lib/validation/chat";

import { renderWithLocale } from "../connectors/ui-helpers";

const en = dictionaries.en.studio;
const PROJECT_ID = "6f1d0c52-1e8a-4c1e-9d6a-2b9f0c7e4a11";
const NOW = "2026-01-01T00:00:00.000Z";
const doc = (marker: string, size = 0) =>
  `<!DOCTYPE html>\n<html><body><h1>${marker}</h1>${"x".repeat(size)}</body></html>`;
const built = (code: string) => `Built.\n\n\`\`\`html\n${code}\n\`\`\``;

interface Body {
  readonly messages: { role: string; content: string }[];
  readonly continueBuild?: boolean;
  readonly studioProject?: { projectId?: string; versionNumber: number; code: string; summary?: string };
}
let bodies: Body[] = [];
let replies: (string | Response)[] = [];
let saveAvailable = true;
let versionCount = 0;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  bodies = [];
  replies = [];
  saveAvailable = true;
  versionCount = 0;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/studio");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    if (url.pathname === "/api/chat") {
      const schema = body.continueBuild ? studioContinueRequestSchema : chatRequestSchema;
      expect(schema.safeParse(body).success).toBe(true);
      bodies.push(body as Body);
      const next = replies.shift() ?? "Okay.";
      if (typeof next !== "string") return next;
      const events: ChatSseEvent[] = [
        { type: "meta", conversationId: "c0a8f3e2-0000-4000-8000-000000000001", title: "T", userMessageId: "u", model: "gemini-3.5-flash-lite" },
        { type: "delta", text: next },
        { type: "done", assistantMessageId: "a", finishReason: "STOP" },
      ];
      return new Response(events.map(encodeChatSseEvent).join(""));
    }
    if (!saveAvailable) return json({ error: "STUDIO_PROJECTS_UNAVAILABLE" }, 503);
    if ((init?.method ?? "GET") === "GET") return json({ projects: [] });
    versionCount += 1;
    return json({
      project: { id: PROJECT_ID, title: "T", model: "gemini-3.5-flash-lite", latestVersionNumber: versionCount, sessionNumber: 1, createdAt: NOW, updatedAt: NOW, activeConversationId: null, timeline: [] },
      version: { id: `s${versionCount}`, versionNumber: versionCount, promptSummary: "", code: "", lineCount: 1, sessionNumber: 1, timeline: [], createdAt: NOW },
    });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function ask(prompt: string, ...next: (string | Response)[]) {
  replies.push(...next);
  const expected = bodies.length + next.length;
  const box = await screen.findByLabelText(bodies.length === 0 ? en.promptPlaceholder : en.followUpPlaceholder);
  await act(async () => {
    fireEvent.change(box, { target: { value: prompt } });
    fireEvent.submit(box.closest("form")!);
  });
  await waitFor(() => expect(bodies.length).toBe(expected));
  await waitFor(() => expect(screen.getByRole("button", { name: en.send })).toBeInTheDocument());
}
const preview = () => document.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
const mount = () => renderWithLocale(<StudioWorkspace />, "en");

describe("Studio project state", () => {
  it("sends the latest complete code with each follow-up, even past every message limit", async () => {
    await mount();
    const v1 = doc("V1", 45_000);
    const v2 = doc("V2", 45_000);
    await ask("Build it", built(v1));
    expect(bodies[0]!.studioProject).toBeUndefined();
    await waitFor(() => expect(versionCount).toBe(1));
    await ask("Edit one", built(v2));
    expect(bodies[1]!.studioProject).toMatchObject({ projectId: PROJECT_ID, versionNumber: 1, code: v1, summary: "Goal: Build it" });
    await waitFor(() => expect(versionCount).toBe(2));
    await ask("Edit two", "Okay.");
    expect(bodies[2]!.studioProject).toMatchObject({ versionNumber: 2, code: v2 });
    // Large code alone no longer forces a new session.
    expect(bodies[2]!.messages.at(-1)!.content).toBe("Edit two");
  });

  it("sends unsaved code without a saved reference", async () => {
    saveAvailable = false;
    await mount();
    await ask("Build it", built(doc("V1")));
    await ask("Edit", "Okay.");
    expect(bodies[1]!.studioProject).toMatchObject({ versionNumber: 1, code: doc("V1") });
    expect(bodies[1]!.studioProject!.projectId).toBeUndefined();
  });

  it.each([
    ["a snippet", "```html\n<button>Red</button>\n```"],
    ["CSS only", "```css\nbutton{color:red}\n```"],
    ["a cut-off snippet", "```html\n<button>Red"],
  ])("keeps the project and preview when an edit returns %s", async (_name, bad) => {
    await mount();
    await ask("Build it", built(doc("V1")));
    await ask("Edit", bad);
    expect(screen.getByText(en.errorIncompleteEdit)).toBeInTheDocument();
    expect(preview()).toContain("<h1>V1</h1>");
    await ask("Again", "Okay.");
    expect(bodies[2]!.studioProject!.code).toBe(doc("V1"));
  });

  it("keeps the last valid preview while a cut-off edit waits to be continued", async () => {
    await mount();
    await ask("Build it", built(doc("V1")));
    const partial = "```html\n<!DOCTYPE html>\n<html><body><h1>PARTIAL</h1>";
    // The edit plus one automatic continuation that makes no progress.
    await ask("Edit", partial, "");
    expect(bodies[2]!.studioProject!.code).toBe(doc("V1"));
    // Only a signal: no prompt text ever leaves the browser.
    expect(bodies[2]).toMatchObject({ continueBuild: true, projectMode: true });
    expect(bodies[2]!.messages).toBeUndefined();
    expect(preview()).toContain("<h1>V1</h1>");
    expect(preview()).not.toContain("PARTIAL");
    replies.push("```html\n<p>the finished ending</p></body></html>\n```");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: en.continueBuilding }));
    });
    await waitFor(() => expect(preview()).toContain("the finished ending"));
    expect(bodies[3]!.studioProject!.code).toBe(doc("V1"));
  });

  it("stops after two automatic continuations and explains a refusal", async () => {
    await mount();
    await ask("Build it", built(doc("V1")));
    const partial = "```html\n<!DOCTYPE html>\n<html><body><h1>PARTIAL</h1>";
    const more = (n: number) => `\`\`\`html\n<section>another part number ${n}</section>`;
    await ask("Edit", partial, more(1), more(2));
    expect(bodies.filter((b) => b.continueBuild)).toHaveLength(2);

    replies.push(json({ error: "STUDIO_CONTINUE_LIMIT", message: "Still unfinished." }, 409));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: en.continueBuilding }));
    });
    expect(await screen.findByText("Still unfinished.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en.continueBuilding })).toBeNull();
    expect(preview()).toContain("<h1>V1</h1>");
  });

  it("shows the size error once, without a pointless new session, and keeps the preview", async () => {
    await mount();
    await ask("Build it", built(doc("V1")));
    await ask("Edit", json({ error: "STUDIO_PROJECT_TOO_LARGE", message: "Too large to edit." }, 413));
    expect(bodies).toHaveLength(2);
    expect(screen.getByText("Too large to edit.")).toBeInTheDocument();
    expect(preview()).toContain("<h1>V1</h1>");
  });
});
