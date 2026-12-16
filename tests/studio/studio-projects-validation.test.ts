import { describe, expect, it } from "vitest";

import {
  MAX_STUDIO_CODE_CHARS,
  MAX_STUDIO_PROMPT_SUMMARY_CHARS,
  MAX_STUDIO_SESSION_NUMBER,
  MAX_STUDIO_TITLE_CHARS,
  MAX_TIMELINE_ENTRIES,
  MAX_TIMELINE_JSON_BYTES,
  capTimeline,
  deriveStudioProjectTitle,
  sanitizeTimelineText,
  utf8ByteLength,
} from "@/lib/studio/projects";
import {
  appendStudioVersionSchema,
  createStudioProjectSchema,
  updateStudioProjectSchema,
} from "@/lib/validation/studio-projects";

const MODEL = "gemini-3.5-flash-lite";
const KEY = "0b7c1d1e-6a1f-4c5e-9f0a-2b3c4d5e6f70";

const version = {
  promptSummary: "Build a landing page",
  code: "<!DOCTYPE html><html><body>Hi</body></html>",
  lineCount: 1,
  sessionNumber: 1,
  timeline: [],
};

describe("createStudioProjectSchema", () => {
  it("accepts a valid payload with an initial version", () => {
    const parsed = createStudioProjectSchema.safeParse({
      title: "  Landing  ",
      model: MODEL,
      idempotencyKey: KEY,
      version,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.title).toBe("Landing");
    expect(parsed.data?.sessionNumber).toBe(1);
    expect(parsed.data?.timeline).toEqual([]);
  });

  it("strips client-supplied user_id / version_number fields", () => {
    const parsed = createStudioProjectSchema.parse({
      title: "T",
      model: MODEL,
      idempotencyKey: KEY,
      user_id: "attacker",
      userId: "attacker",
      latestVersionNumber: 99,
      version: { ...version, versionNumber: 42, version_number: 42, user_id: "x" },
    });
    expect(parsed).not.toHaveProperty("user_id");
    expect(parsed).not.toHaveProperty("userId");
    expect(parsed).not.toHaveProperty("latestVersionNumber");
    expect(parsed.version).not.toHaveProperty("versionNumber");
    expect(parsed.version).not.toHaveProperty("version_number");
    expect(parsed.version).not.toHaveProperty("user_id");
  });

  it("enforces title, model and idempotency key bounds", () => {
    const base = { title: "T", model: MODEL, idempotencyKey: KEY };
    expect(createStudioProjectSchema.safeParse({ ...base, title: "   " }).success).toBe(false);
    expect(
      createStudioProjectSchema.safeParse({ ...base, title: "x".repeat(MAX_STUDIO_TITLE_CHARS + 1) }).success,
    ).toBe(false);
    expect(createStudioProjectSchema.safeParse({ ...base, model: "gpt-unknown" }).success).toBe(false);
    expect(createStudioProjectSchema.safeParse({ ...base, idempotencyKey: "short" }).success).toBe(false);
    expect(createStudioProjectSchema.safeParse({ ...base, idempotencyKey: "bad key!!" }).success).toBe(false);
    expect(createStudioProjectSchema.safeParse({ ...base, activeConversationId: "nope" }).success).toBe(false);
  });

  it("requires positive bounded integer session numbers", () => {
    const base = { title: "T", model: MODEL, idempotencyKey: KEY };
    for (const bad of [0, -1, 1.5, MAX_STUDIO_SESSION_NUMBER + 1]) {
      expect(createStudioProjectSchema.safeParse({ ...base, sessionNumber: bad }).success).toBe(false);
    }
    expect(createStudioProjectSchema.safeParse({ ...base, sessionNumber: 3 }).success).toBe(true);
  });
});

describe("appendStudioVersionSchema", () => {
  const base = { ...version, idempotencyKey: KEY };

  it("bounds code size, line count and prompt summary", () => {
    expect(appendStudioVersionSchema.safeParse(base).success).toBe(true);
    expect(appendStudioVersionSchema.safeParse({ ...base, code: "" }).success).toBe(false);
    expect(
      appendStudioVersionSchema.safeParse({ ...base, code: "x".repeat(MAX_STUDIO_CODE_CHARS + 1) }).success,
    ).toBe(false);
    expect(appendStudioVersionSchema.safeParse({ ...base, lineCount: 0 }).success).toBe(false);
    expect(
      appendStudioVersionSchema.safeParse({
        ...base,
        promptSummary: "x".repeat(MAX_STUDIO_PROMPT_SUMMARY_CHARS + 1),
      }).success,
    ).toBe(false);
  });

  it("ignores a client-trusted versionNumber", () => {
    const parsed = appendStudioVersionSchema.parse({ ...base, versionNumber: 7, user_id: "x" });
    expect(parsed).not.toHaveProperty("versionNumber");
    expect(parsed).not.toHaveProperty("user_id");
  });

  it("rejects unknown timeline entry types and oversized timelines", () => {
    expect(
      appendStudioVersionSchema.safeParse({ ...base, timeline: [{ type: "code", text: "<html>" }] }).success,
    ).toBe(false);
    expect(
      appendStudioVersionSchema.safeParse({
        ...base,
        timeline: [{ type: "handoff", sessionNumber: 0, versionNumber: 1 }],
      }).success,
    ).toBe(false);
    const tooMany = Array.from({ length: MAX_TIMELINE_ENTRIES + 1 }, () => ({ type: "user", text: "hi" }));
    expect(appendStudioVersionSchema.safeParse({ ...base, timeline: tooMany }).success).toBe(false);
  });

  it("strips raw code blobs from timeline text", () => {
    const parsed = appendStudioVersionSchema.parse({
      ...base,
      timeline: [
        { type: "user", text: "Make it blue" },
        { type: "assistant", text: "Done!\n```html\n<!DOCTYPE html><html></html>\n```\nEnjoy.", versionNumber: 2 },
        { type: "handoff", sessionNumber: 2, versionNumber: 2 },
      ],
    });
    expect(parsed.timeline).toEqual([
      { type: "user", text: "Make it blue" },
      { type: "assistant", text: "Done!\nEnjoy.", versionNumber: 2 },
      { type: "handoff", sessionNumber: 2, versionNumber: 2 },
    ]);
    expect(JSON.stringify(parsed.timeline)).not.toContain("<html");
  });
});

describe("updateStudioProjectSchema", () => {
  it("requires at least one field and allows clearing the conversation", () => {
    expect(updateStudioProjectSchema.safeParse({}).success).toBe(false);
    expect(updateStudioProjectSchema.safeParse({ user_id: "x" }).success).toBe(false);
    expect(updateStudioProjectSchema.safeParse({ activeConversationId: null }).success).toBe(true);
    expect(updateStudioProjectSchema.safeParse({ title: "Renamed" }).success).toBe(true);
  });
});

describe("sanitizeTimelineText / deriveStudioProjectTitle", () => {
  it("removes fences, inline fences, documents, head/body/script/style blocks", () => {
    const text = [
      "Intro",
      "```css",
      "body { color: red }",
      "```",
      "Inline: ```js\nconst x = 1;\n```",
      "<head><title>x</title></head>",
      "<body><main>hi</main></body>",
      "<script>alert(1)</script>",
      "<style>.a{}</style>",
      "<!DOCTYPE html><html><body>x</body></html>",
      "Outro",
    ].join("\n");
    expect(sanitizeTimelineText(text)).toBe("Intro\nInline:\n\nOutro");
    expect(sanitizeTimelineText("Start\n```html\n<div>unterminated")).toBe("Start");
  });

  it("caps multi-byte timelines within the UTF-8 byte budget", () => {
    const cjkChunk = "漢".repeat(1_800); // 5,400 UTF-8 bytes per entry
    const entries = Array.from({ length: 60 }, (_, i) => ({
      type: "user" as const,
      text: `${i}:${cjkChunk}`,
    }));
    const capped = capTimeline(entries);
    expect(capped[0]).toMatchObject({ type: "user", text: `0:${cjkChunk}` });
    expect(utf8ByteLength(JSON.stringify(capped))).toBeLessThanOrEqual(MAX_TIMELINE_JSON_BYTES);
  });

  it("derives a short title from the first prompt", () => {
    expect(deriveStudioProjectTitle("  Build a **todo** app  ")).toBe("Build a todo app");
    const long = deriveStudioProjectTitle(
      "Create a stunning responsive landing page for a coffee shop with menu, gallery and contact form",
    );
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
    expect(deriveStudioProjectTitle("```html\n<html></html>\n```", "Untitled")).toBe("Untitled");
  });
});
