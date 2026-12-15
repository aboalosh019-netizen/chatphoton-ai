"use client";

export interface TokenEstimate {
  readonly tokens: number;
  readonly chars: number;
}

export interface ContextBudgetEstimate {
  readonly used: number;
  readonly budget: number;
  readonly percent: number;
  readonly breakdown: {
    readonly draft: number;
    readonly history: number;
    readonly systemPrompt: number;
    readonly personaPrompt: number;
    readonly framingOverhead: number;
  };
}

const FRAMING_OVERHEAD_PER_MESSAGE = 4;
const SYSTEM_PROMPT_FRAMING = 4;

const EMOJI_CODE_POINT_MIN = 0x1f000;
function isArabicCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0600 && cp <= 0x06ff) ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0x08a0 && cp <= 0x08ff) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  );
}

const ARABIC_CHARS_PER_TOKEN = 1.8;
const STANDARD_CHARS_PER_TOKEN = 4;
const TOKENS_PER_EMOJI = 2;

/** Fallback only when a label is truly unparseable (callers can detect via `parseContextWindow`). */
export const FALLBACK_CONTEXT_WINDOW = 8192;

export function estimateTokens(text: string): TokenEstimate {
  if (!text) return { tokens: 0, chars: 0 };

  let arabicChars = 0;
  let standardChars = 0;
  let emojiCount = 0;

  // Smart punctuation (—, …, curly quotes, NBSP) and other non-Arabic text count as standard text.
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint >= EMOJI_CODE_POINT_MIN) {
      emojiCount++;
    } else if (isArabicCodePoint(codePoint)) {
      arabicChars++;
    } else {
      standardChars++;
    }
  }

  return {
    tokens:
      Math.ceil(arabicChars / ARABIC_CHARS_PER_TOKEN) +
      Math.ceil(standardChars / STANDARD_CHARS_PER_TOKEN) +
      emojiCount * TOKENS_PER_EMOJI,
    chars: text.length,
  };
}

export function estimateContextBudget(params: {
  readonly draft: string;
  readonly messages: readonly {
    readonly role: "user" | "assistant";
    readonly content: string;
    readonly versions?: readonly { readonly content: string }[];
    readonly activeVersionIndex?: number;
  }[];
  readonly systemInstruction: string;
  readonly activePersonaSystemPrompt?: string;
  readonly modelContextWindow: number;
}): ContextBudgetEstimate {
  const { draft, messages, systemInstruction, activePersonaSystemPrompt, modelContextWindow } = params;

  const draftEstimate = estimateTokens(draft);
  const draftTokens = draftEstimate.tokens;

  let historyTokens = 0;
  for (const msg of messages) {
    let content = msg.content;
    if (msg.role === "assistant" && msg.versions && msg.versions.length > 0) {
      const idx = Math.min(msg.activeVersionIndex ?? 0, msg.versions.length - 1);
      content = msg.versions[idx]?.content ?? msg.content;
    }
    historyTokens += estimateTokens(content).tokens + FRAMING_OVERHEAD_PER_MESSAGE;
  }

  const systemPromptText = activePersonaSystemPrompt ?? systemInstruction ?? "";
  const systemPromptTokens = estimateTokens(systemPromptText).tokens + SYSTEM_PROMPT_FRAMING;

  const personaPromptTokens = activePersonaSystemPrompt
    ? estimateTokens(activePersonaSystemPrompt).tokens
    : 0;

  const framingOverhead = messages.length * FRAMING_OVERHEAD_PER_MESSAGE + SYSTEM_PROMPT_FRAMING;

  const used = draftTokens + historyTokens + systemPromptTokens + personaPromptTokens + framingOverhead;
  const budget = modelContextWindow;
  const percent = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;

  return {
    used,
    budget,
    percent,
    breakdown: {
      draft: draftTokens,
      history: historyTokens,
      systemPrompt: systemPromptTokens,
      personaPrompt: personaPromptTokens,
      framingOverhead,
    },
  };
}

/**
 * Parses labels like "128K", "1M", "1.5M", "1,000K", "128k tokens" or "131072".
 * Returns `null` when the label cannot be parsed so callers never silently use a wrong window.
 */
/** Adds extra draft/attachment tokens to a history-only estimate without recomputing history. */
export function addDraftTokens(
  base: ContextBudgetEstimate,
  extraDraftTokens: number,
): ContextBudgetEstimate {
  const used = base.used + extraDraftTokens;
  return {
    used,
    budget: base.budget,
    percent: base.budget > 0 ? Math.min(100, Math.round((used / base.budget) * 100)) : 0,
    breakdown: { ...base.breakdown, draft: base.breakdown.draft + extraDraftTokens },
  };
}

export function parseContextWindow(label: string): number | null {
  const match = label
    .trim()
    .replace(/,/g, "")
    .match(/^(\d+(?:\.\d+)?)\s*([KM])?\s*(?:tokens?)?\+?$/i);
  if (!match || !match[1]) return null;
  const value = parseFloat(match[1]);
  const unit = match[2]?.toUpperCase();
  const parsed =
    unit === "M" ? value * 1_000_000 : unit === "K" ? value * 1_000 : value;
  const rounded = Math.round(parsed);
  return rounded > 0 ? rounded : null;
}

export function parseContextWindowLabel(label: string): number {
  return parseContextWindow(label) ?? FALLBACK_CONTEXT_WINDOW;
}

/**
 * The server trims history to a per-plan token ceiling (see `trimConversationContext`),
 * so the usable budget is the smaller of the model window and that ceiling.
 */
export function resolveEffectiveContextBudget(
  modelWindowLabel: string,
  planTokenLimit: number,
): number {
  const modelWindow = parseContextWindowLabel(modelWindowLabel);
  return planTokenLimit > 0 ? Math.min(modelWindow, planTokenLimit) : modelWindow;
}
