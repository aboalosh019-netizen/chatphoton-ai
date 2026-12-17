/**
 * Memory Refresh checkpoints for Project Studio (pure, testable).
 *
 * A checkpoint is a timeline marker that restarts the model context from the
 * code of one version plus a short deterministic summary. Older turns stay
 * visible in the UI but are never sent to `/api/chat` again; requests carry
 * only the checkpoint's code snapshot, its summary and the turns after it.
 * No extra model call is made and the preview/versions are never touched.
 */
import { stripStudioCode } from "@/components/studio/studio-code-extractor";
import {
  chunkCode,
  estimateHistoryChars,
  summarizeRecentEdits,
} from "@/components/studio/studio-handoff";
import {
  MESSAGE_CHAR_BUDGET,
  buildApiHistory,
  clampText,
  type ApiMessage,
  type HistorySourceMessage,
} from "@/components/studio/studio-versions";
import {
  MAX_CHECKPOINT_SUMMARY_CHARS,
  sanitizeTimelineText,
} from "@/lib/studio/projects";
import {
  MAX_CHAT_HISTORY_MESSAGES,
  MAX_CHAT_TOTAL_CHARS,
} from "@/lib/validation/chat";

export { MAX_CHECKPOINT_SUMMARY_CHARS };

/** Visible chat messages since the last memory boundary before suggesting a refresh. */
export const MEMORY_SUGGEST_MESSAGE_THRESHOLD = 10;
/** Estimated context size (chars) before suggesting a refresh. */
export const MEMORY_SUGGEST_CHAR_THRESHOLD = 24_000;
const GOAL_SUMMARY_CHARS = 280;

export interface MemoryCheckpoint {
  /** Id of the version (= assistant message id) whose code is the snapshot. */
  readonly versionId: string | null;
  /** Version number at creation; re-resolved from `versionId` when serialized. */
  readonly versionNumber: number;
  readonly summary: string;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Sanitized, single-paragraph, length-capped summary (no code blobs). */
export function normalizeCheckpointSummary(text: string): string {
  return sanitizeTimelineText(oneLine(sanitizeTimelineText(text, 8_000)), MAX_CHECKPOINT_SUMMARY_CHARS);
}

/**
 * Deterministic project summary from the visible transcript: original goal
 * plus the most recent edit requests. No model call.
 */
export function buildAutoSummary(
  turns: readonly { readonly role: string; readonly content: string }[],
): string {
  const userTurns = turns.filter((m) => m.role === "user").map((m) => m.content);
  const goal = clampText(oneLine(userTurns[0] ?? ""), GOAL_SUMMARY_CHARS);
  if (!goal) return "";
  const edits = summarizeRecentEdits(userTurns.slice(1)).slice(-3);
  const text = edits.length > 0 ? `Goal: ${goal} · Recent edits: ${edits.join("; ")}` : `Goal: ${goal}`;
  return normalizeCheckpointSummary(text);
}

/** Index of the most recent checkpoint marker, or -1. */
export function findLastCheckpointIndex(messages: readonly { readonly role: string }[]): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === "checkpoint") return i;
  }
  return -1;
}

/** Index of the active memory boundary: the later of the session start and the last checkpoint. */
export function activeBoundaryIndex(
  messages: readonly { readonly role: string }[],
  segmentStartIndex: number,
): number {
  return Math.max(segmentStartIndex, findLastCheckpointIndex(messages));
}

/** User/assistant messages after the active memory boundary. */
export function countTurnsSinceBoundary(
  messages: readonly { readonly role: string }[],
  segmentStartIndex: number,
): number {
  const start = Math.max(0, activeBoundaryIndex(messages, segmentStartIndex));
  return messages.slice(start).filter((m) => m.role === "user" || m.role === "assistant").length;
}

export function shouldSuggestMemoryRefresh(params: {
  readonly turnCount: number;
  readonly estimatedChars: number;
}): boolean {
  return (
    params.turnCount >= MEMORY_SUGGEST_MESSAGE_THRESHOLD ||
    params.estimatedChars >= MEMORY_SUGGEST_CHAR_THRESHOLD
  );
}

/**
 * Checkpoint preamble: the summary as a user turn, then the exact snapshot
 * code as the assistant's prior output (split only if over the per-message
 * limit). With `includeCode` false (a newer build follows the checkpoint) the
 * snapshot is replaced by a one-line note to keep the payload lean.
 */
export function buildCheckpointPreamble(params: {
  readonly checkpoint: MemoryCheckpoint;
  readonly code: string | null;
  readonly includeCode: boolean;
}): ApiMessage[] {
  const v = `v${params.checkpoint.versionNumber}`;
  const summary = params.checkpoint.summary || "(not provided)";
  const head = [
    `[Project Studio · Memory refreshed · checkpoint ${v}]`,
    `Project summary: ${summary}`,
    "Earlier conversation turns were intentionally dropped from this context.",
  ];
  if (!params.code || !params.includeCode) {
    return [
      { role: "user", content: clampText(head.join("\n"), MESSAGE_CHAR_BUDGET) },
      {
        role: "assistant",
        content: params.code
          ? `(Checkpoint snapshot ${v} — superseded by a later version below.)`
          : "Understood. Continuing from the refreshed project memory.",
      },
    ];
  }
  const chunks = chunkCode(params.code);
  const parts = chunks.length;
  const out: ApiMessage[] = [
    {
      role: "user",
      content: clampText(
        [...head, `Send the exact current code (${v}); it is the single source of truth.`].join("\n"),
        MESSAGE_CHAR_BUDGET,
      ),
    },
  ];
  chunks.forEach((chunk, index) => {
    if (index > 0) out.push({ role: "user", content: `Send part ${index + 1} of ${parts}.` });
    const header =
      parts === 1
        ? `Current project code (${v}):`
        : `Current project code (${v}), part ${index + 1} of ${parts} — concatenate all parts verbatim:`;
    out.push({ role: "assistant", content: `${header}\n\n\`\`\`html\n${chunk}\n\`\`\`` });
  });
  return out;
}

/**
 * Outgoing `/api/chat` messages sliced from a checkpoint: preamble (summary +
 * snapshot code) followed by the turns after the checkpoint, ending with the
 * new user prompt. Nothing before the checkpoint is ever included.
 *
 * `postTurns` must contain only messages after the checkpoint (new prompt last).
 * `baseMessageId` is the version the follow-up edits; when it is the snapshot
 * itself, later builds are reduced to prose so only the snapshot carries code.
 */
export function buildCheckpointHistory(params: {
  readonly checkpoint: MemoryCheckpoint;
  readonly code: string | null;
  readonly postTurns: readonly HistorySourceMessage[];
  readonly baseMessageId: string | null;
}): ApiMessage[] {
  const { checkpoint, postTurns, baseMessageId } = params;
  const baseIsSnapshot =
    baseMessageId === null || baseMessageId === checkpoint.versionId ||
    !postTurns.some((m) => m.id === baseMessageId && m.role === "assistant");
  const turns = baseIsSnapshot
    ? postTurns.map((m) =>
        m.role === "assistant" ? { ...m, content: stripStudioCode(m.content) || "(Earlier project version.)" } : m,
      )
    : postTurns;
  const preamble = buildCheckpointPreamble({
    checkpoint,
    code: params.code,
    includeCode: baseIsSnapshot,
  });

  let core = buildApiHistory(turns, baseIsSnapshot ? null : baseMessageId);
  const total = () => estimateHistoryChars(preamble) + estimateHistoryChars(core);
  while (
    core.length > 1 &&
    (core.length + preamble.length > MAX_CHAT_HISTORY_MESSAGES || total() > MAX_CHAT_TOTAL_CHARS - 1024)
  ) {
    core = core.slice(1);
  }
  while (core.length > 1 && core[0]?.role !== "user") core = core.slice(1);
  return [...preamble, ...core];
}

/**
 * The version whose code a checkpoint carries: by id, else (ids are not stable
 * across reloads of trimmed histories) the newest version at or below its number.
 */
export function resolveCheckpointVersion<
  V extends { readonly id: string; readonly versionNumber: number; readonly code: string },
>(checkpoint: MemoryCheckpoint, versions: readonly V[]): V | null {
  if (checkpoint.versionId) {
    const byId = versions.find((v) => v.id === checkpoint.versionId);
    if (byId) return byId;
  }
  let best: V | null = null;
  for (const v of versions) {
    if (v.versionNumber <= checkpoint.versionNumber && (!best || v.versionNumber > best.versionNumber)) {
      best = v;
    }
  }
  return best;
}
