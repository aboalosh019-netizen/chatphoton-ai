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

function isArabicOrNonAscii(char: string): boolean {
  const code = char.charCodeAt(0);
  return code > 127 || /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(char);
}

export function estimateTokens(text: string): TokenEstimate {
  if (!text) return { tokens: 0, chars: 0 };

  let arabicNonAsciiChars = 0;
  let asciiChars = 0;

  for (const char of text) {
    if (isArabicOrNonAscii(char)) {
      arabicNonAsciiChars++;
    } else {
      asciiChars++;
    }
  }

  const arabicTokens = Math.ceil(arabicNonAsciiChars / 1.8);
  const asciiTokens = Math.ceil(asciiChars / 4);

  return {
    tokens: arabicTokens + asciiTokens,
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

export function parseContextWindowLabel(label: string): number {
  const match = label.match(/^(\d+(?:\.\d+)?)\s*([KM])?$/i);
  if (!match || !match[1]) return 8192;
  const value = parseFloat(match[1]);
  const unit = match[2]?.toUpperCase();
  if (unit === "M") return Math.round(value * 1_000_000);
  if (unit === "K") return Math.round(value * 1_000);
  return Math.round(value);
}