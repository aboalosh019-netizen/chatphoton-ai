/**
 * Shared (client + server) Studio project-history primitives: limits,
 * lightweight timeline shape, code-blob sanitizer and auto-title.
 * Pure and dependency-free so it is safe on both sides and easy to test.
 */

export const MAX_STUDIO_TITLE_CHARS = 160;
export const MAX_STUDIO_MODEL_CHARS = 80;
export const MAX_STUDIO_PROMPT_SUMMARY_CHARS = 500;
export const MAX_STUDIO_CODE_CHARS = 600_000;
export const MAX_STUDIO_LINE_COUNT = 200_000;
export const MAX_STUDIO_SESSION_NUMBER = 10_000;
export const MAX_STUDIO_VERSION_NUMBER = 10_000;
export const MAX_TIMELINE_ENTRIES = 200;
export const MAX_TIMELINE_TEXT_CHARS = 2_000;
/** Serialized timeline budget (DB check allows 256 KiB; keep well below). */
export const MAX_TIMELINE_JSON_CHARS = 120_000;
export const STUDIO_PROJECTS_LIST_LIMIT = 50;
export const STUDIO_PROJECT_VERSIONS_LIMIT = 50;
export const AUTO_TITLE_MAX_CHARS = 60;

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export type StudioTimelineEntry =
  | { readonly type: "user"; readonly text: string }
  | { readonly type: "assistant"; readonly text: string; readonly versionNumber?: number }
  | { readonly type: "handoff"; readonly sessionNumber: number; readonly versionNumber: number };

export const TIMELINE_ENTRY_TYPES = ["user", "assistant", "handoff"] as const;

const OPEN_FENCE = /^[ \t]*(`{3,}|~{3,})/;
const HTML_DOCUMENT = /<!doctype\s+html[\s\S]*?(?:<\/html\s*>|$)|<html\b[\s\S]*?(?:<\/html\s*>|$)/gi;
const SCRIPT_OR_STYLE = /<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;

/** Drops fenced code blocks line by line (an unterminated fence runs to the end). */
function stripFencedBlocks(text: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    if (fence === null) {
      const match = OPEN_FENCE.exec(line);
      if (match) fence = match[1] ?? "```";
      else out.push(line);
    } else if (line.trim().startsWith(fence) && line.trim().replace(/[`~]/g, "") === "") {
      fence = null;
    }
  }
  return out.join("\n");
}

/**
 * Removes raw HTML/CSS/JS blobs (fenced code blocks, full documents, inline
 * `<script>`/`<style>` blocks) and clamps the result, keeping prose intact.
 */
export function sanitizeTimelineText(text: string, max = MAX_TIMELINE_TEXT_CHARS): string {
  const cleaned = stripFencedBlocks(text.replace(/\r\n?/g, "\n"))
    .replace(HTML_DOCUMENT, "")
    .replace(SCRIPT_OR_STYLE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max - 1)}…`;
}

/** Keeps the first entry (original goal) and the newest ones within budget. */
export function capTimeline(entries: readonly StudioTimelineEntry[]): StudioTimelineEntry[] {
  let out = entries.length > MAX_TIMELINE_ENTRIES
    ? [entries[0]!, ...entries.slice(-(MAX_TIMELINE_ENTRIES - 1))]
    : [...entries];
  while (out.length > 1 && JSON.stringify(out).length > MAX_TIMELINE_JSON_CHARS) {
    out = [out[0]!, ...out.slice(2)];
  }
  return out;
}

/** Normalizes untrusted entries: sanitized text, bounded integers, known types only. */
export function normalizeTimeline(entries: readonly StudioTimelineEntry[]): StudioTimelineEntry[] {
  const out: StudioTimelineEntry[] = [];
  for (const entry of entries) {
    if (entry.type === "handoff") {
      out.push({ type: "handoff", sessionNumber: entry.sessionNumber, versionNumber: entry.versionNumber });
      continue;
    }
    const text = sanitizeTimelineText(entry.text);
    if (entry.type === "assistant" && (text || entry.versionNumber)) {
      out.push(
        entry.versionNumber
          ? { type: "assistant", text, versionNumber: entry.versionNumber }
          : { type: "assistant", text },
      );
    } else if (entry.type === "user" && text) {
      out.push({ type: "user", text });
    }
  }
  return capTimeline(out);
}

/** Short project title derived from the first user prompt. */
export function deriveStudioProjectTitle(prompt: string, fallback = "Untitled project"): string {
  const oneLine = sanitizeTimelineText(prompt, 4_000)
    .replace(/[#*_`>~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!oneLine) return fallback;
  if (oneLine.length <= AUTO_TITLE_MAX_CHARS) return oneLine;
  const cut = oneLine.slice(0, AUTO_TITLE_MAX_CHARS - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space >= AUTO_TITLE_MAX_CHARS / 2 ? cut.slice(0, space) : cut).trim()}…`;
}

export interface StudioProjectSummary {
  readonly id: string;
  readonly title: string;
  readonly model: string;
  readonly latestVersionNumber: number;
  readonly sessionNumber: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface StudioProjectDetail extends StudioProjectSummary {
  readonly activeConversationId: string | null;
  readonly timeline: StudioTimelineEntry[];
}

export interface StudioProjectVersionDto {
  readonly id: string;
  readonly versionNumber: number;
  readonly promptSummary: string;
  readonly code: string;
  readonly lineCount: number;
  readonly sessionNumber: number;
  readonly timeline: StudioTimelineEntry[];
  readonly createdAt: string;
}
