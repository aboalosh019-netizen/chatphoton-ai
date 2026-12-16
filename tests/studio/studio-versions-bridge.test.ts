import { describe, expect, it } from "vitest";

import {
  buildFixPrompt,
  buildStandaloneViewerDocument,
  injectPreviewErrorCatcher,
  parsePreviewError,
} from "@/components/studio/studio-preview-bridge";
import {
  buildApiHistory,
  buildContinuationPrompt,
  createVersion,
  resolveViewedVersion,
  type HistorySourceMessage,
} from "@/components/studio/studio-versions";

const doc = (n: number) => `<!DOCTYPE html>\n<html><head><title>v${n}</title></head><body>${n}</body></html>`;
const reply = (n: number) => `Built v${n}.\n\n\`\`\`html\n${doc(n)}\n\`\`\``;

const messages: HistorySourceMessage[] = [
  { id: "u1", role: "user", content: "build", status: "done" },
  { id: "a1", role: "assistant", content: reply(1), status: "done" },
  { id: "u2", role: "user", content: "change", status: "done" },
  { id: "a2", role: "assistant", content: reply(2), status: "done" },
  { id: "u3", role: "user", content: "again", status: "done" },
];

describe("version history", () => {
  it("numbers versions sequentially and summarizes the prompt", () => {
    const v1 = createVersion([], { id: "a1", prompt: "  build\n a   thing ", code: "a\nb", now: 1 });
    const v2 = createVersion([v1], { id: "a2", prompt: "x".repeat(200), code: "c", now: 2 });
    expect([v1.versionNumber, v2.versionNumber]).toEqual([1, 2]);
    expect(v1.promptSummary).toBe("build a thing");
    expect(v1.lineCount).toBe(2);
    expect(v2.promptSummary.length).toBeLessThanOrEqual(80);
  });

  it("views the selected version, else the latest", () => {
    const v1 = createVersion([], { id: "a1", prompt: "p", code: "1" });
    const v2 = createVersion([v1], { id: "a2", prompt: "p", code: "2" });
    expect(resolveViewedVersion([v1, v2], null)?.id).toBe("a2");
    expect(resolveViewedVersion([v1, v2], "a1")?.id).toBe("a1");
    expect(resolveViewedVersion([v1, v2], "gone")?.id).toBe("a2");
    expect(resolveViewedVersion([], null)).toBeNull();
  });

  it("sends only the latest project's full code by default", () => {
    const history = buildApiHistory(messages);
    expect(history.map((m) => m.content).join("\n")).toContain(doc(2));
    expect(history.map((m) => m.content).join("\n")).not.toContain(doc(1));
  });

  it("branches from the viewed older version (single full-code payload)", () => {
    const history = buildApiHistory(messages, "a1");
    const all = history.map((m) => m.content).join("\n");
    expect(all).toContain(doc(1));
    expect(all).not.toContain(doc(2));
    expect(history[history.length - 1]?.role).toBe("user");
  });

  it("builds a compact continuation prompt with only the last 60 lines", () => {
    const code = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join("\n");
    const prompt = buildContinuationPrompt("make a game", code);
    expect(prompt).toContain("line 200");
    expect(prompt).toContain("line 141");
    expect(prompt).not.toContain("line 140\n");
    expect(prompt).toContain("</html>");
  });
});

describe("preview error bridge", () => {
  const html = doc(1);

  it("injects the catcher into the preview head without changing line numbers", () => {
    const out = injectPreviewErrorCatcher(html);
    expect(out).toContain("studio-preview-error");
    expect(out).toContain("unhandledrejection");
    expect(out.indexOf("data-studio-catcher")).toBeLessThan(out.indexOf("<title>"));
    expect(out.split("\n")).toHaveLength(html.split("\n").length);
  });

  it("leaves the original (displayed/copied/downloaded) source untouched", () => {
    const original = `${html}`;
    injectPreviewErrorCatcher(original);
    expect(original).toBe(html);
    expect(html).not.toContain("studio-preview-error");
  });

  it("keeps the doctype first when there is no head/html tag", () => {
    expect(injectPreviewErrorCatcher("<!DOCTYPE html><p>x</p>").startsWith("<!DOCTYPE html><script")).toBe(true);
    expect(injectPreviewErrorCatcher("<p>x</p>").startsWith("<script")).toBe(true);
  });

  it("validates untrusted messages and builds the fix prompt", () => {
    expect(parsePreviewError({ type: "other", message: "x" })).toBeNull();
    expect(parsePreviewError({ type: "studio-preview-error", message: "  " })).toBeNull();
    expect(parsePreviewError(null)).toBeNull();
    const err = parsePreviewError({ type: "studio-preview-error", message: "x is not defined", line: 12 });
    expect(err).toEqual({ message: "x is not defined", line: 12 });
    expect(buildFixPrompt("Fix:", [err!])).toBe("Fix:\n- x is not defined (line 12)");
  });

  it("wraps the project in a sandboxed viewer for Open in New Tab", () => {
    const viewer = buildStandaloneViewerDocument('<p a="1">&</p>', "t<x>");
    expect(viewer).toContain('sandbox="allow-scripts');
    expect(viewer).not.toContain("allow-same-origin");
    expect(viewer).toContain("srcdoc=\"<p a=&quot;1&quot;>&amp;</p>\"");
    expect(viewer).toContain("<title>tx</title>");
  });
});
