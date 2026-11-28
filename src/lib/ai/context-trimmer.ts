import { PLAN_LIMITS, type SubscriptionPlan } from "@/config/plans";

export interface TrimmableAttachmentLike {
  readonly textContent?: string;
  readonly dataBase64?: string;
}

export interface TrimmableMessageLike {
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly attachments?: readonly TrimmableAttachmentLike[];
}

export interface ContextTrimOptions {
  readonly maxMessages?: number;
  readonly maxChars?: number;
  readonly maxEstimatedTokens?: number;
}

export interface ContextTrimResult<T extends TrimmableMessageLike> {
  readonly messages: readonly T[];
  readonly trimmedCount: number;
  readonly estimatedChars: number;
  readonly estimatedTokens: number;
}

const CHARS_PER_ESTIMATED_TOKEN = 4;

export function estimateMessageChars(msg: TrimmableMessageLike): number {
  let chars = msg.content.length;
  for (const att of msg.attachments ?? []) {
    if (att.textContent) {
      chars += att.textContent.length;
    } else if (att.dataBase64) {
      // Charge a fixed 1,200-char (~300 token) context budget proxy per binary/vision attachment.
      chars += 1_200;
    }
  }
  return chars;
}

export function estimateTokensFromChars(charCount: number): number {
  if (charCount <= 0) return 0;
  return Math.ceil(charCount / CHARS_PER_ESTIMATED_TOKEN);
}

/**
 * Trims conversation history prior to invoking upstream paid AI providers:
 *  - Keeps at most `10` recent messages for Free users and `18` for Pro users (configurable).
 *  - Enforces a total character / estimated token ceiling so huge pasted logs in older turns
 *    do not blow up upstream input-token billing.
 *  - Always retains the latest message (the active user prompt), safely truncating its text
 *    only if that single message alone exceeds `maxChars`.
 *  - Strips any leading orphaned `assistant` message when more than 1 turn remains so
 *    providers expecting `user`-first conversation histories (e.g. Gemini) stay valid.
 */
export function trimConversationContext<T extends TrimmableMessageLike>(
  messages: readonly T[],
  plan: SubscriptionPlan,
  options?: ContextTrimOptions,
): ContextTrimResult<T> {
  if (messages.length === 0) {
    return {
      messages: [],
      trimmedCount: 0,
      estimatedChars: 0,
      estimatedTokens: 0,
    };
  }

  const defaults = PLAN_LIMITS[plan];
  const maxMessages = Math.max(1, options?.maxMessages ?? defaults.maxContextMessages);
  const tokenDerivedCharCap =
    options?.maxEstimatedTokens !== undefined
      ? Math.max(256, options.maxEstimatedTokens * CHARS_PER_ESTIMATED_TOKEN)
      : undefined;
  const maxChars = Math.max(
    256,
    tokenDerivedCharCap !== undefined && options?.maxChars !== undefined
      ? Math.min(options.maxChars, tokenDerivedCharCap)
      : (tokenDerivedCharCap ?? options?.maxChars ?? defaults.maxContextChars),
  );

  // Step 1: Slice to the most recent `maxMessages` turns.
  const recentSlice =
    messages.length > maxMessages
      ? messages.slice(messages.length - maxMessages)
      : [...messages];

  // Step 2: Walk backwards from the newest message while respecting `maxChars`.
  const keptReversed: T[] = [];
  let runningChars = 0;

  for (let idx = recentSlice.length - 1; idx >= 0; idx -= 1) {
    const candidate = recentSlice[idx]!;
    const msgChars = estimateMessageChars(candidate);

    if (keptReversed.length === 0) {
      // Always retain the latest message; clamp its content only if it alone exceeds maxChars.
      if (candidate.content.length > maxChars) {
        const clamped = {
          ...candidate,
          content: candidate.content.slice(0, maxChars),
        } as T;
        const clampedChars = estimateMessageChars(clamped);
        keptReversed.push(clamped);
        runningChars += clampedChars;
      } else {
        keptReversed.push(candidate);
        runningChars += msgChars;
      }
      continue;
    }

    if (runningChars + msgChars > maxChars) {
      break;
    }

    keptReversed.push(candidate);
    runningChars += msgChars;
  }

  const kept = keptReversed.reverse();

  // Step 3: Ensure history begins with a `user` turn when possible (prevents orphaned leading assistant replies).
  while (kept.length > 1 && kept[0]?.role === "assistant") {
    const removed = kept.shift()!;
    runningChars = Math.max(0, runningChars - estimateMessageChars(removed));
  }

  return {
    messages: kept,
    trimmedCount: Math.max(0, messages.length - kept.length),
    estimatedChars: runningChars,
    estimatedTokens: estimateTokensFromChars(runningChars),
  };
}
