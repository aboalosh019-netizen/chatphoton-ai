/**
 * Lightweight, dependency-free extractor for Project Studio.
 *
 * Scans streamed or completed model output for fenced HTML / CSS / JS code
 * blocks and composes the latest runnable project into a single HTML document
 * suitable for a sandboxed `iframe srcDoc`.
 */

export type StudioCodeLanguage = "html" | "css" | "js";

export interface StudioCodeBlock {
  readonly language: StudioCodeLanguage | null;
  readonly code: string;
  /** `false` while the closing fence has not streamed in yet. */
  readonly complete: boolean;
}

export interface StudioProject {
  /** Full HTML document, ready for `srcDoc`. */
  readonly html: string;
  /** `false` when any contributing block is still streaming. */
  readonly complete: boolean;
}

export type StudioPhase = "planning" | "building" | "ready";

const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;

function normalizeLanguage(raw: string): StudioCodeLanguage | null {
  const lang = raw.trim().toLowerCase().replace(/^\{?\.?/, "").replace(/\}$/, "");
  if (["html", "htm", "xhtml", "xml+html"].includes(lang)) return "html";
  if (["css", "style", "styles"].includes(lang)) return "css";
  if (["js", "javascript", "mjs", "jsx", "script"].includes(lang)) return "js";
  return null;
}

function looksLikeHtml(code: string): boolean {
  return /^\s*(<!doctype html|<html[\s>]|<head[\s>]|<body[\s>])/i.test(code);
}

/**
 * Splits `text` into fenced code blocks. An unterminated trailing fence is
 * returned with `complete: false` so partial streams render progressively.
 */
export function parseStudioCodeBlocks(text: string): StudioCodeBlock[] {
  const blocks: StudioCodeBlock[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const endsWithNewline = text.endsWith("\n");

  let open: { fence: string; lang: string; body: string[] } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const isLastLine = i === lines.length - 1;

    if (!open) {
      const match = OPEN_FENCE.exec(line);
      if (!match) continue;
      // The opening line itself is still streaming: language not final yet.
      if (isLastLine && !endsWithNewline) {
        blocks.push({ language: null, code: "", complete: false });
        return blocks;
      }
      open = { fence: match[1] ?? "```", lang: match[2] ?? "", body: [] };
      continue;
    }

    const trimmed = line.trim();
    const isClose =
      trimmed.length >= open.fence.length &&
      trimmed[0] === open.fence[0] &&
      /^(`{3,}|~{3,})$/.test(trimmed);

    if (isClose) {
      blocks.push(finalizeBlock(open.lang, open.body.join("\n"), true));
      open = null;
      continue;
    }

    open.body.push(line);
  }

  if (open) {
    blocks.push(finalizeBlock(open.lang, open.body.join("\n"), false));
  }

  return blocks;
}

function finalizeBlock(
  rawLang: string,
  code: string,
  complete: boolean,
): StudioCodeBlock {
  let language = normalizeLanguage(rawLang);
  if (!language && !rawLang.trim() && looksLikeHtml(code)) {
    language = "html";
  }
  return { language, code, complete };
}

function injectBefore(html: string, tagPattern: RegExp, snippet: string): string {
  const match = tagPattern.exec(html);
  if (!match) return `${html}\n${snippet}`;
  return `${html.slice(0, match.index)}${snippet}\n${html.slice(match.index)}`;
}

/** Wraps an HTML fragment in a minimal, mobile-ready document shell. */
export function wrapStudioDocument(fragment: string): string {
  if (/<html[\s>]/i.test(fragment) || /^\s*<!doctype/i.test(fragment)) {
    return fragment;
  }
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    "</head>",
    "<body>",
    fragment,
    "</body>",
    "</html>",
  ].join("\n");
}

/** Raw (unfenced) HTML document embedded in prose, e.g. `<!DOCTYPE html>…`. */
function extractRawHtml(text: string): StudioProject | null {
  const start = text.search(/<!doctype html|<html[\s>]/i);
  if (start < 0) return null;
  const rest = text.slice(start);
  const end = rest.search(/<\/html\s*>/i);
  if (end < 0) return { html: rest, complete: false };
  const closeLen = /<\/html\s*>/i.exec(rest.slice(end))?.[0].length ?? 7;
  return { html: rest.slice(0, end + closeLen), complete: true };
}

/**
 * Returns the latest runnable project in `text`, or `null` when none exists.
 *
 * - Prefers the last HTML block; CSS / JS blocks that follow it in the same
 *   reply are inlined into `<head>` / before `</body>`.
 * - Falls back to CSS / JS-only blocks wrapped in a document shell.
 * - Falls back to unfenced raw HTML documents.
 */
export function extractStudioProject(text: string): StudioProject | null {
  if (!text) return null;

  const blocks = parseStudioCodeBlocks(text).filter(
    (block) => block.language !== null && block.code.trim().length > 0,
  );

  let htmlIndex = -1;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    if (blocks[i]?.language === "html") {
      htmlIndex = i;
      break;
    }
  }
  const htmlBlock = htmlIndex >= 0 ? blocks[htmlIndex] : undefined;

  const companions = blocks.slice(htmlIndex + 1);
  const css = companions.filter((b) => b.language === "css");
  const js = companions.filter((b) => b.language === "js");

  if (htmlIndex < 0 && css.length === 0 && js.length === 0) {
    return extractRawHtml(text);
  }

  let html = wrapStudioDocument(htmlBlock?.code ?? "");
  let complete = htmlBlock?.complete ?? true;

  if (css.length > 0) {
    const styleTag = `<style>\n${css.map((b) => b.code).join("\n\n")}\n</style>`;
    html = injectBefore(html, /<\/head\s*>/i, styleTag);
  }
  if (js.length > 0) {
    const scriptTag = `<script>\n${js.map((b) => b.code).join("\n\n")}\n</script>`;
    html = injectBefore(html, /<\/body\s*>/i, scriptTag);
  }
  for (const block of [...css, ...js]) {
    if (!block.complete) complete = false;
  }

  return { html, complete };
}

/** Removes fenced code (complete or streaming) to leave the agent's prose. */
export function stripStudioCode(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let fence: string | null = null;

  for (const line of lines) {
    if (!fence) {
      const match = OPEN_FENCE.exec(line);
      if (match) {
        fence = match[1] ?? "```";
        continue;
      }
      out.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (
      trimmed.length >= fence.length &&
      trimmed[0] === fence[0] &&
      /^(`{3,}|~{3,})$/.test(trimmed)
    ) {
      fence = null;
    }
  }

  let prose = out.join("\n");
  const rawStart = prose.search(/<!doctype html|<html[\s>]/i);
  if (rawStart >= 0) {
    const rest = prose.slice(rawStart);
    const closeMatch = /<\/html\s*>/i.exec(rest);
    prose =
      prose.slice(0, rawStart) +
      (closeMatch ? rest.slice(closeMatch.index + closeMatch[0].length) : "");
  }

  return prose.replace(/\n{3,}/g, "\n\n").trim();
}

/** Planning (prose only) -> Building (code streaming) -> Ready (finished). */
export function detectStudioPhase(text: string, streaming: boolean): StudioPhase {
  if (!streaming) return "ready";
  if (parseStudioCodeBlocks(text).length > 0) return "building";
  if (/<!doctype html|<html[\s>]/i.test(text)) return "building";
  return "planning";
}

/** Reads `<title>` from a document, if present. */
export function readStudioTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = match?.[1]?.replace(/\s+/g, " ").trim();
  return title ? title : null;
}

/**
 * Produces a filesystem-safe `.html` filename (Unicode letters kept so Arabic
 * titles survive; reserved / control characters stripped).
 */
export function toSafeHtmlFilename(source: string | null | undefined): string {
  const base = (source ?? "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "")
    .toLowerCase();
  return `${base || "project"}.html`;
}

/**
 * `true` when a finished reply looks cut off: an HTML document that never
 * reached `</html>`, or an unterminated code fence around a fragment.
 * A document that is complete but merely lacks the closing fence is NOT
 * truncated (nothing is missing from the runnable code).
 */
export function isCodeTruncated(
  rawText: string,
  extractedCode: string | null | undefined,
): boolean {
  if (!extractedCode || !extractedCode.trim()) return false;

  const blocks = parseStudioCodeBlocks(rawText);
  const last = blocks[blocks.length - 1];
  const openFence = Boolean(last && !last.complete && last.code.trim().length > 0);

  const docStart = rawText.search(/<!doctype html|<html[\s>]/i);
  if (docStart >= 0) {
    return !/<\/html\s*>/i.test(rawText.slice(docStart));
  }
  return openFence;
}

const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})[ \t]*[^`\s]*[^`]*$/;
const CLOSE_FENCE_LINE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** Seam lines shorter than this are too generic (`}`, `</div>`) to dedupe on. */
const MIN_OVERLAP_CHARS = 12;
const MAX_OVERLAP_LINES = 40;

/** Strips fences / prose around a continuation reply, leaving only code lines. */
function cleanContinuation(raw: string): string[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const open = lines.findIndex((line) => FENCE_LINE.test(line));
  let body = lines;
  if (open >= 0) {
    const rest = lines.slice(open + 1);
    const close = rest.findIndex((line) => CLOSE_FENCE_LINE.test(line));
    body = close >= 0 ? rest.slice(0, close) : rest;
  }
  while (body.length > 0 && body[0]?.trim() === "") body = body.slice(1);
  while (body.length > 0 && body[body.length - 1]?.trim() === "") body = body.slice(0, -1);
  return body;
}

/**
 * Merges a continuation reply onto `previousCode`: removes markdown fences,
 * drops lines the model repeated at the seam, and cuts after `</html>`.
 */
export function stitchContinuedCode(
  previousCode: string,
  continuationRaw: string,
): string {
  const prev = previousCode.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  const prevLines = prev.split("\n");
  let cont = cleanContinuation(continuationRaw);
  if (cont.length === 0) return prev;

  // The cut-off last line was re-emitted in full: replace instead of append.
  const prevLast = (prevLines[prevLines.length - 1] ?? "").trim();
  const contFirst = (cont[0] ?? "").trim();
  if (
    prevLast.length >= MIN_OVERLAP_CHARS &&
    contFirst.length > prevLast.length &&
    contFirst.startsWith(prevLast)
  ) {
    prevLines.pop();
  } else {
    const max = Math.min(MAX_OVERLAP_LINES, prevLines.length, cont.length);
    for (let k = max; k >= 1; k -= 1) {
      const tail = prevLines.slice(prevLines.length - k).map((l) => l.trim());
      const head = cont.slice(0, k).map((l) => l.trim());
      if (tail.every((line, i) => line === head[i])) {
        if (tail.join("").length >= MIN_OVERLAP_CHARS) cont = cont.slice(k);
        break;
      }
    }
  }

  let merged = [...prevLines, ...cont].join("\n");
  const close = /<\/html\s*>/i.exec(merged);
  if (close) merged = merged.slice(0, close.index + close[0].length);
  return merged;
}

/** Re-composes a reply from its prose and (possibly still streaming) code. */
export function composeStudioReply(
  prose: string,
  code: string,
  closed: boolean,
  trailingProse = "",
): string {
  const head = prose.trim() ? `${prose.trim()}\n\n` : "";
  const tail = closed && trailingProse.trim() ? `\n\n${trailingProse.trim()}` : "";
  return `${head}\`\`\`html\n${code}${closed ? "\n```" : ""}${tail}`;
}

/** Last `count` lines of `code`, used as the seam context for a continuation. */
export function tailLines(code: string, count: number): string {
  return code.replace(/\r\n?/g, "\n").split("\n").slice(-count).join("\n");
}

/** Prose a continuation reply placed after its closing fence (e.g. next modules). */
export function continuationTrailingProse(continuationRaw: string): string {
  const lines = continuationRaw.replace(/\r\n?/g, "\n").split("\n");
  const open = lines.findIndex((line) => FENCE_LINE.test(line));
  if (open < 0) return "";
  const rest = lines.slice(open + 1);
  const close = rest.findIndex((line) => CLOSE_FENCE_LINE.test(line));
  return close >= 0 ? rest.slice(close + 1).join("\n").trim() : "";
}
