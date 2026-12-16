import { describe, expect, it } from "vitest";

import {
  composeStudioReply,
  extractStudioProject,
  isCodeTruncated,
  stitchContinuedCode,
} from "@/components/studio/studio-code-extractor";

const check = (raw: string) => isCodeTruncated(raw, extractStudioProject(raw)?.html);

describe("isCodeTruncated", () => {
  it("flags an HTML document without </html>", () => {
    expect(check("Plan\n```html\n<!DOCTYPE html>\n<html><body><script>let a = 1;")).toBe(true);
    expect(check("<!DOCTYPE html>\n<html><body><p>hi</p>")).toBe(true);
  });

  it("accepts a complete document, even if the closing fence is missing", () => {
    expect(check("```html\n<!DOCTYPE html>\n<html><body></body></html>\n```")).toBe(false);
    expect(check("```html\n<!DOCTYPE html>\n<html><body></body></html>")).toBe(false);
  });

  it("flags an unclosed fence around a fragment, not a closed one", () => {
    expect(check("```html\n<div>hello")).toBe(true);
    expect(check("```html\n<div>hello</div>\n```")).toBe(false);
  });

  it("is false when there is no code", () => {
    expect(isCodeTruncated("just prose", null)).toBe(false);
    expect(isCodeTruncated("", "")).toBe(false);
  });
});

describe("stitchContinuedCode", () => {
  const prev = ["<html>", "<body>", "<script>", "  const total = items.length;", "  function render() {"].join("\n");

  it("strips markdown fences and trailing prose", () => {
    const out = stitchContinuedCode(prev, "```html\n    draw();\n  }\n</script>\n</body>\n</html>\n```\nDone!");
    expect(out).toBe(`${prev}\n    draw();\n  }\n</script>\n</body>\n</html>`);
  });

  it("drops lines repeated at the seam", () => {
    const out = stitchContinuedCode(
      prev,
      "  const total = items.length;\n  function render() {\n    draw();\n  }\n</script></body></html>",
    );
    expect(out).toBe(`${prev}\n    draw();\n  }\n</script></body></html>`);
  });

  it("replaces a cut-off last line that is re-emitted in full", () => {
    const out = stitchContinuedCode(`${prev}\n    const el = docum`, "    const el = document.body;\n</script></body></html>");
    expect(out).toBe(`${prev}\n    const el = document.body;\n</script></body></html>`);
  });

  it("does not dedupe short generic lines like closing braces", () => {
    const out = stitchContinuedCode("a\n}", "}\n</html>");
    expect(out).toBe("a\n}\n}\n</html>");
  });

  it("cuts anything after </html> and handles empty continuations", () => {
    expect(stitchContinuedCode("<html>\n<body>", "</body>\n</html>\nextra")).toBe("<html>\n<body>\n</body>\n</html>");
    expect(stitchContinuedCode("<html>", "  \n")).toBe("<html>");
  });

  it("produces a non-truncated build that the extractor round-trips", () => {
    const stitched = stitchContinuedCode("<!DOCTYPE html>\n<html><body>", "</body></html>");
    const reply = composeStudioReply("Plan", stitched, true);
    expect(isCodeTruncated(reply, extractStudioProject(reply)?.html)).toBe(false);
    expect(extractStudioProject(reply)?.html).toBe(stitched);
  });
});
