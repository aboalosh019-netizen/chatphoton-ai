import { describe, expect, it } from "vitest";

import {
  detectStudioPhase,
  extractStudioProject,
  parseStudioCodeBlocks,
  readStudioTitle,
  stripStudioCode,
  toSafeHtmlFilename,
} from "@/components/studio/studio-code-extractor";

const FULL_DOC =
  "<!DOCTYPE html>\n<html>\n<head><title>Neon Cafe</title></head>\n<body><h1>Hi</h1></body>\n</html>";

describe("Project Studio code extractor", () => {
  it("extracts the latest completed html block", () => {
    const text = `Plan:\n- hero\n\n\`\`\`html\n<p>old</p>\n\`\`\`\n\nUpdated:\n\`\`\`html\n${FULL_DOC}\n\`\`\`\nDone.`;
    const project = extractStudioProject(text);
    expect(project?.complete).toBe(true);
    expect(project?.html).toBe(FULL_DOC);
  });

  it("returns partial projects while the fence is still streaming", () => {
    const project = extractStudioProject("Plan\n```html\n<!DOCTYPE html>\n<html><body><h1>Buil");
    expect(project?.complete).toBe(false);
    expect(project?.html).toContain("<h1>Buil");
  });

  it("does not treat a half-streamed opening fence line as code", () => {
    expect(parseStudioCodeBlocks("Plan\n```ht")).toEqual([
      { language: null, code: "", complete: false },
    ]);
    expect(extractStudioProject("Plan\n```ht")).toBeNull();
    expect(detectStudioPhase("Plan\n```ht", true)).toBe("building");
  });

  it("inlines trailing css and js blocks into the html document", () => {
    const text =
      "```html\n<!DOCTYPE html><html><head></head><body><div id=a></div></body></html>\n```\n" +
      "```css\nbody{color:red}\n```\n```javascript\nconsole.log(1)\n```";
    const html = extractStudioProject(text)?.html ?? "";
    expect(html.indexOf("body{color:red}")).toBeLessThan(html.indexOf("</head>"));
    expect(html.indexOf("console.log(1)")).toBeLessThan(html.indexOf("</body>"));
  });

  it("wraps fragments and css/js-only output in a document shell", () => {
    expect(extractStudioProject("```html\n<p>x</p>\n```")?.html).toMatch(/^<!DOCTYPE html>[\s\S]*<p>x<\/p>/);
    expect(extractStudioProject("```js\nalert(1)\n```")?.html).toContain("<script>\nalert(1)\n</script>");
  });

  it("detects unlabeled html fences and raw unfenced documents", () => {
    expect(extractStudioProject(`\`\`\`\n${FULL_DOC}\n\`\`\``)?.html).toBe(FULL_DOC);
    expect(extractStudioProject(`Here you go: ${FULL_DOC} enjoy`)?.html).toBe(FULL_DOC);
    expect(extractStudioProject("```python\nprint(1)\n```")).toBeNull();
    expect(extractStudioProject("just prose")).toBeNull();
  });

  it("strips code from the agent prose", () => {
    expect(stripStudioCode(`Plan:\n- a\n\n\`\`\`html\n${FULL_DOC}\n\`\`\`\n\nEnjoy!`)).toBe("Plan:\n- a\n\nEnjoy!");
    expect(stripStudioCode("Plan\n```html\n<div>streaming")).toBe("Plan");
  });

  it("reports Planning -> Building -> Ready phases", () => {
    expect(detectStudioPhase("Outlining the plan…", true)).toBe("planning");
    expect(detectStudioPhase("Plan\n```html\n<div>", true)).toBe("building");
    expect(detectStudioPhase("anything", false)).toBe("ready");
  });

  it("builds safe .html filenames, keeping Unicode letters", () => {
    expect(readStudioTitle(FULL_DOC)).toBe("Neon Cafe");
    expect(toSafeHtmlFilename("Neon Cafe")).toBe("neon-cafe.html");
    expect(toSafeHtmlFilename('../../etc/<passwd>:*?"|')).toBe("etc-passwd.html");
    expect(toSafeHtmlFilename("لوحة تحليلات")).toBe("لوحة-تحليلات.html");
    expect(toSafeHtmlFilename("")).toBe("project.html");
    expect(toSafeHtmlFilename(null)).toBe("project.html");
    expect(toSafeHtmlFilename("a".repeat(200))).toHaveLength(65);
  });
});
