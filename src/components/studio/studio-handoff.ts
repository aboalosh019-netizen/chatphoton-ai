/**
 * Fresh Session Handoff for Project Studio (pure, testable).
 *
 * A Studio project can span several backend conversations ("sessions"). When a
 * session's history grows large, the next request starts a brand-new
 * conversation (no `conversationId`) whose payload carries only what matters:
 * the original goal, the last few edit requests, and the EXACT code of the
 * active version as the single source of truth.
 */
import {
  MESSAGE_CHAR_BUDGET,
  clampText,
  type ApiMessage,
} from "@/components/studio/studio-versions";
import {
  MAX_CHAT_HISTORY_MESSAGES,
  MAX_CHAT_TOTAL_CHARS,
} from "@/lib/validation/chat";

/** Completed user turns in a session before a proactive handoff. */
export const HANDOFF_TURN_THRESHOLD = 6;
/**
 * Estimated history size (chars) before a proactive handoff. Matches the
 * smallest server-side context ceiling, so turns are handed off before the
 * server starts silently trimming older context.
 */
export const HANDOFF_CHAR_THRESHOLD = 32_000;
export const MAX_RECENT_EDITS = 5;
const GOAL_MAX_CHARS = 1_200;
const EDIT_MAX_CHARS = 200;
/** Room per code chunk for its header and the ```html fence. */
const CODE_CHUNK_CHARS = MESSAGE_CHAR_BUDGET - 256;
/** Total code that fits one request next to the brief and the edit request. */
const MAX_CARRIED_CODE_CHARS = MAX_CHAT_TOTAL_CHARS - 16_000;

export interface StudioSessionState {
  /** 1-based backend conversation counter shown as "Session #N". */
  readonly sessionNumber: number;
  /** Index into the Studio timeline where the current session starts. */
  readonly segmentStartIndex: number;
  /** Manual "Fresh Memory": hand off on the next prompt. */
  readonly handoffQueued: boolean;
  /** Carried goal + edits, replayed ahead of later turns in this session. */
  readonly brief: string | null;
}

export const INITIAL_SESSION_STATE: StudioSessionState = {
  sessionNumber: 1,
  segmentStartIndex: 0,
  handoffQueued: false,
  brief: null,
};

export function queueHandoff(state: StudioSessionState): StudioSessionState {
  return state.handoffQueued ? state : { ...state, handoffQueued: true };
}

/** Advances to the next session. Never touches versions or the timeline. */
export function startNextSession(
  state: StudioSessionState,
  params: { readonly segmentStartIndex: number; readonly brief: string },
): StudioSessionState {
  return {
    sessionNumber: state.sessionNumber + 1,
    segmentStartIndex: params.segmentStartIndex,
    handoffQueued: false,
    brief: params.brief,
  };
}

export function estimateHistoryChars(messages: readonly ApiMessage[]): number {
  return messages.reduce((sum, m) => sum + m.content.length, 0);
}

export function shouldAutoHandoff(params: {
  readonly segmentTurnCount: number;
  readonly estimatedHistoryChars: number;
}): boolean {
  return (
    params.segmentTurnCount >= HANDOFF_TURN_THRESHOLD ||
    params.estimatedHistoryChars >= HANDOFF_CHAR_THRESHOLD
  );
}

export type HandoffReason = "none" | "manual" | "auto" | "carry";

/**
 * Whether the next follow-up needs a fresh session. `carry` means the base
 * version was built in an earlier session, so its code is not in this one.
 */
export function decideHandoff(params: {
  readonly hasVersion: boolean;
  readonly handoffQueued: boolean;
  readonly baseInSegment: boolean;
  readonly segmentTurnCount: number;
  readonly estimatedHistoryChars: number;
}): HandoffReason {
  if (!params.hasVersion) return "none";
  if (params.handoffQueued) return "manual";
  if (!params.baseInSegment) return "carry";
  return shouldAutoHandoff(params) ? "auto" : "none";
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The last `MAX_RECENT_EDITS` edit requests, one compact line each. */
export function summarizeRecentEdits(editPrompts: readonly string[]): string[] {
  return editPrompts
    .map(oneLine)
    .filter(Boolean)
    .slice(-MAX_RECENT_EDITS)
    .map((edit) => clampText(edit, EDIT_MAX_CHARS));
}

export interface HandoffInput {
  readonly originalGoal: string;
  readonly recentEdits: readonly string[];
  readonly activeVersionCode: string;
  readonly activeVersionNumber: number;
  readonly nextPrompt: string;
  readonly sessionNumber: number;
}

/** Compact project memory: original goal + last edits (no code). */
export function buildHandoffBrief(
  input: Pick<HandoffInput, "originalGoal" | "recentEdits" | "sessionNumber">,
): string {
  const edits = summarizeRecentEdits(input.recentEdits);
  return [
    `[Project Studio · Session #${input.sessionNumber} · carried-over memory]`,
    `Original project goal: ${clampText(oneLine(input.originalGoal), GOAL_MAX_CHARS) || "(not provided)"}`,
    edits.length > 0
      ? `Most recent edits (oldest → newest):\n${edits.map((e) => `- ${e}`).join("\n")}`
      : "No edits yet.",
  ].join("\n");
}

/** Splits code into per-message chunks within the request limits. */
export function chunkCode(code: string): string[] {
  const carried =
    code.length > MAX_CARRIED_CODE_CHARS ? code.slice(0, MAX_CARRIED_CODE_CHARS) : code;
  const chunks: string[] = [];
  for (let i = 0; i < carried.length; i += CODE_CHUNK_CHARS) {
    chunks.push(carried.slice(i, i + CODE_CHUNK_CHARS));
  }
  return chunks.length > 0 ? chunks : [""];
}

/**
 * Schema-valid message array for a brand-new `POST /api/chat` (no
 * `conversationId`). The exact active code rides as the assistant's last
 * output (split into parts only if it exceeds the per-message limit); the
 * brief + new request form the final user message, so server-side trimming
 * (which drops the oldest turns first) never loses them.
 */
export function buildHandoffPayload(input: HandoffInput): ApiMessage[] {
  const v = `v${input.activeVersionNumber}`;
  const chunks = chunkCode(input.activeVersionCode);
  const parts = chunks.length;

  const payload: ApiMessage[] = [
    {
      role: "user",
      content: `[Project Studio · Session #${input.sessionNumber}] This continues an existing project in a fresh conversation. Send the exact current code (${v}).`,
    },
  ];
  chunks.forEach((chunk, index) => {
    if (index > 0) {
      payload.push({ role: "user", content: `Send part ${index + 1} of ${parts}.` });
    }
    const header =
      parts === 1
        ? `Current project code (${v}):`
        : `Current project code (${v}), part ${index + 1} of ${parts} — concatenate all parts verbatim:`;
    payload.push({ role: "assistant", content: `${header}\n\n\`\`\`html\n${chunk}\n\`\`\`` });
  });

  const brief = buildHandoffBrief(input);
  const fixed = [
    brief,
    "",
    `The code in your previous message${parts > 1 ? "s" : ""} is the exact current ${v} and the single source of truth. Apply ONLY the edit below to it, keep everything else unchanged, and reply with the complete updated HTML document in one \`\`\`html block.`,
    "",
    "Edit request:",
  ].join("\n");
  const room = Math.max(256, MESSAGE_CHAR_BUDGET - fixed.length - 1);
  payload.push({ role: "user", content: `${fixed}\n${clampText(input.nextPrompt.trim(), room)}` });
  return payload;
}

/**
 * Replays the carried brief ahead of a session's own history, dropping the
 * oldest turns if needed to stay within the request limits.
 */
export function prependBrief(history: readonly ApiMessage[], brief: string | null): ApiMessage[] {
  if (!brief) return [...history];
  const preamble: ApiMessage[] = [
    { role: "user", content: clampText(brief, MESSAGE_CHAR_BUDGET) },
    { role: "assistant", content: "Understood. Continuing from the carried-over project memory." },
  ];
  let core = [...history];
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

/** Context window / payload size overflow wording (providers + this API's own 400). */
const CONTEXT_LIMIT_PATTERN =
  /context[\s_-]*(?:length|window)|maximum[\s_-]*context|prompt[\s_-]*is[\s_-]*too[\s_-]*long|too[\s_-]*many[\s_-]*tokens|payload[\s_-]*too[\s_-]*large|request[\s_-]*size[\s_-]*limit/i;
/** Rate limits are never retried as a handoff (a new conversation would not help). */
const RATE_LIMIT_PATTERN = /rate[\s_-]*limit|per[\s_-]*minute|requests[\s_-]*per|too[\s_-]*many[\s_-]*requests/i;

/**
 * A `413`, or a `400` / pre-output stream error whose text names a context or
 * payload-size overflow. `429` and rate-limit wording are always excluded.
 */
export function isContextLimitError(params: {
  readonly status?: number;
  readonly code?: string;
  readonly message?: string;
}): boolean {
  if (params.status === 429) return false;
  const text = `${params.code ?? ""} ${params.message ?? ""}`;
  if (RATE_LIMIT_PATTERN.test(text)) return false;
  if (params.status === 413) return true;
  if (params.status !== undefined && params.status !== 400) return false;
  return CONTEXT_LIMIT_PATTERN.test(text);
}

export function formatSessionLabel(template: string, sessionNumber: number, versionNumber?: number): string {
  return template.replace("{n}", String(sessionNumber)).replace("{v}", String(versionNumber ?? ""));
}

export interface HandoffMarker {
  readonly sessionNumber: number;
  readonly versionNumber: number;
}

/**
 * Plans a handoff to the next session: the fresh-conversation payload, the
 * advanced session state, and the timeline divider. `timeline` is the visible
 * transcript before the new prompt; only its user turns are read, so old
 * (bloated) assistant replies never reach the payload.
 */
export function planHandoff(params: {
  readonly state: StudioSessionState;
  readonly timeline: readonly { readonly role: string; readonly content: string }[];
  readonly baseVersion: { readonly code: string; readonly versionNumber: number };
  readonly nextPrompt: string;
  readonly segmentStartIndex: number;
}): { payload: ApiMessage[]; state: StudioSessionState; marker: HandoffMarker } {
  const userTurns = params.timeline.filter((m) => m.role === "user").map((m) => m.content);
  const sessionNumber = params.state.sessionNumber + 1;
  const input: HandoffInput = {
    originalGoal: userTurns[0] ?? params.nextPrompt,
    recentEdits: userTurns.slice(1),
    activeVersionCode: params.baseVersion.code,
    activeVersionNumber: params.baseVersion.versionNumber,
    nextPrompt: params.nextPrompt,
    sessionNumber,
  };
  return {
    payload: buildHandoffPayload(input),
    state: startNextSession(params.state, {
      segmentStartIndex: params.segmentStartIndex,
      brief: buildHandoffBrief(input),
    }),
    marker: { sessionNumber, versionNumber: params.baseVersion.versionNumber },
  };
}
