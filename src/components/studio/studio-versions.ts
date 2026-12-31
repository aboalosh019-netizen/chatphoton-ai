/**
 * Version history + request-history helpers for Project Studio (pure, testable).
 */
import {
  extractStudioProject,
  parseStudioCodeBlocks,
  stripStudioCode,
  tailLines,
} from "@/components/studio/studio-code-extractor";
import type { StudioTimelineEntry } from "@/lib/studio/projects";
import {
  MAX_CHAT_HISTORY_MESSAGES,
  MAX_CHAT_MESSAGE_CHARS,
  MAX_CHAT_TOTAL_CHARS,
} from "@/lib/validation/chat";

export const MESSAGE_CHAR_BUDGET = MAX_CHAT_MESSAGE_CHARS - 512;
const EARLIER_VERSION_NOTE = "(Earlier project version.)";

export interface StudioVersion {
  /** Equals the id of the assistant message that produced this build. */
  readonly id: string;
  readonly versionNumber: number;
  readonly promptSummary: string;
  readonly code: string;
  readonly lineCount: number;
  readonly createdAt: number;
  /** Cloud project holding a saved copy of this exact version, once saved. */
  readonly savedProjectId?: string;
  /** Session the version was built in (restored from cloud history). */
  readonly sessionNumber?: number;
  /** Lightweight per-version timeline snapshot (cloud history; never code). */
  readonly timeline?: readonly StudioTimelineEntry[];
}

export interface HistorySourceMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly status: "streaming" | "done" | "stopped" | "error";
}

export interface ApiMessage {
  readonly role: "user" | "assistant";
  readonly content: string;
}

/** `studioProject` field of a Studio `/api/chat` request (see `chatRequestSchema`). */
export interface StudioProjectPayload {
  readonly projectId?: string;
  readonly versionNumber: number;
  readonly code: string;
  readonly summary?: string;
}

/** Current project state sent apart from chat history with every follow-up. */
export function buildProjectPayload(version: StudioVersion, summary: string): StudioProjectPayload {
  return {
    ...(version.savedProjectId ? { projectId: version.savedProjectId } : {}),
    versionNumber: version.versionNumber,
    code: version.code,
    ...(summary ? { summary } : {}),
  };
}

/** Index where a whole HTML document starts in a reply, or -1 (snippet, CSS/JS, prose). */
export function findDocumentStart(raw: string): number {
  return raw.search(/<!doctype html|<html[\s>]/i);
}

/**
 * Whether a finished follow-up reply may replace an existing project: it must
 * hold a whole HTML document (never a snippet or CSS/JS-only answer) and no
 * companion CSS/JS block may be cut off.
 */
export function isCompleteProjectReply(raw: string): boolean {
  const start = findDocumentStart(raw);
  if (start < 0 || !/<\/html\s*>/i.test(raw.slice(start))) return false;
  const last = parseStudioCodeBlocks(raw).at(-1);
  return !last || last.complete || last.language === "html";
}

export function clampText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function createVersion(
  existing: readonly StudioVersion[],
  params: { id: string; prompt: string; code: string; now?: number },
): StudioVersion {
  const versionNumber = existing.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;
  return {
    id: params.id,
    versionNumber,
    promptSummary: clampText(params.prompt.replace(/\s+/g, " ").trim(), 80),
    code: params.code,
    lineCount: params.code.split("\n").length,
    createdAt: params.now ?? Date.now(),
  };
}

/** The version being viewed: the selected one, else the latest. */
export function resolveViewedVersion(
  versions: readonly StudioVersion[],
  activeVersionId: string | null,
): StudioVersion | null {
  if (activeVersionId) {
    const active = versions.find((v) => v.id === activeVersionId);
    if (active) return active;
  }
  return versions[versions.length - 1] ?? null;
}

/**
 * Builds a request history that satisfies `chatRequestSchema`: only the base
 * project (the viewed version, else the latest) keeps its full code, older
 * assistant turns are reduced to their prose, and the oldest turns are dropped
 * to stay within the per-request size limits.
 */
export function buildApiHistory(
  messages: readonly HistorySourceMessage[],
  baseMessageId: string | null = null,
): ApiMessage[] {
  const usable = messages.filter(
    (m) => m.content.trim().length > 0 && (m.role === "user" || m.status !== "error"),
  );

  let baseIndex = baseMessageId
    ? usable.findIndex((m) => m.id === baseMessageId && m.role === "assistant")
    : -1;
  if (baseIndex < 0) {
    for (let i = usable.length - 1; i >= 0; i -= 1) {
      const candidate = usable[i];
      if (candidate?.role === "assistant" && extractStudioProject(candidate.content)) {
        baseIndex = i;
        break;
      }
    }
  }

  const mapped: ApiMessage[] = usable.map((m, index) => {
    if (m.role === "user") {
      return { role: "user", content: clampText(m.content, MESSAGE_CHAR_BUDGET) };
    }
    const prose = clampText(stripStudioCode(m.content), 2000);
    if (index !== baseIndex) {
      return { role: "assistant", content: prose || EARLIER_VERSION_NOTE };
    }
    if (m.content.length <= MESSAGE_CHAR_BUDGET) {
      return { role: "assistant", content: m.content };
    }
    const project = extractStudioProject(m.content);
    const code = project?.html ?? "";
    const composed = `${prose}\n\n\`\`\`html\n${code}\n\`\`\``;
    return { role: "assistant", content: clampText(composed, MESSAGE_CHAR_BUDGET) };
  });

  let trimmed = mapped.slice(-MAX_CHAT_HISTORY_MESSAGES);
  const total = () => trimmed.reduce((sum, m) => sum + m.content.length, 0);
  while (trimmed.length > 1 && total() > MAX_CHAT_TOTAL_CHARS - 1024) {
    trimmed = trimmed.slice(1);
  }
  while (trimmed.length > 1 && trimmed[0]?.role !== "user") {
    trimmed = trimmed.slice(1);
  }
  return trimmed;
}

export const CONTINUATION_TAIL_LINES = 60;

/** Compact, self-contained prompt that asks the model to resume a cut-off build. */
export function buildContinuationPrompt(
  originalPrompt: string,
  code: string,
  editsExistingProject = false,
): string {
  const tail = tailLines(code, CONTINUATION_TAIL_LINES);
  return [
    `Original request: ${clampText(originalPrompt.replace(/\s+/g, " ").trim(), 600)}`,
    "",
    `Your previous reply was cut off before the end of the document. These are the last ${CONTINUATION_TAIL_LINES} lines already generated:`,
    "```html",
    tail,
    "```",
    "",
    ...(editsExistingProject
      ? [
          "The project code above is the version before this edit: keep every remaining part the request does not change.",
          "",
        ]
      : []),
    "Continue strictly from the next line after the last line above. Do NOT repeat any previous code. Output only the remaining code in one ```html block, finishing through the closing </html> tag. No explanations.",
  ].join("\n");
}
