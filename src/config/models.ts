/**
 * Verified Google Gemini model registry for ChatPhoton AI.
 *
 * Every `id` below is a canonical model identifier verified against the
 * official Google Gemini API documentation (`ai.google.dev/gemini-api/docs/models`)
 * and the installed `@google/genai` SDK. Never invent model strings here.
 */

export type AIProviderId = "gemini" | "openai-compatible";

export type ModelTier = "fast" | "balanced" | "reasoning" | "preview";

export interface AIModelConfig {
  readonly id: string;
  readonly provider: AIProviderId;
  readonly label: string;
  readonly shortLabel: string;
  readonly tier: ModelTier;
  readonly description: {
    readonly en: string;
    readonly ar: string;
  };
  readonly contextWindowLabel: string;
  readonly supportsVision: boolean;
  readonly supportsDocuments: boolean;
  readonly supportsThinking: boolean;
  readonly isDefault?: boolean;
}

export const AI_MODELS = [
  {
    id: "gemini-2.5-flash",
    provider: "gemini",
    label: "Gemini 2.5 Flash",
    shortLabel: "2.5 Flash",
    tier: "balanced",
    description: {
      en: "Balanced speed, multimodal understanding, and everyday reasoning.",
      ar: "توازن مثالي بين السرعة والفهم متعدد الوسائط والاستدلال اليومي.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: true,
    isDefault: true,
  },
  {
    id: "gemini-2.5-pro",
    provider: "gemini",
    label: "Gemini 2.5 Pro",
    shortLabel: "2.5 Pro",
    tier: "reasoning",
    description: {
      en: "Deep reasoning for complex engineering, math, and long documents.",
      ar: "استدلال عميق للهندسة المعقدة والرياضيات والمستندات الطويلة.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: true,
  },
  {
    id: "gemini-3.8-flash",
    provider: "gemini",
    label: "Gemini 3.8 Flash",
    shortLabel: "3.8 Flash",
    tier: "balanced",
    description: {
      en: "Next-generation high-velocity Flash tuned for agentic workflows.",
      ar: "الجيل الأحدث من Flash عالي السرعة والمحسّن لسير العمل الذكي.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: true,
  },
  {
    id: "gemini-3.5-flash-lite",
    provider: "gemini",
    label: "Gemini 3.5 Flash-Lite",
    shortLabel: "3.5 Lite",
    tier: "fast",
    description: {
      en: "Ultra-low latency responses for quick drafts, summaries, and Q&A.",
      ar: "استجابة فائقة السرعة للمسودات السريعة والتلخيص والأسئلة المباشرة.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: false,
  },
  {
    id: "gemini-3.1-pro-preview",
    provider: "gemini",
    label: "Gemini 3.1 Pro (Preview)",
    shortLabel: "3.1 Pro",
    tier: "preview",
    description: {
      en: "Frontier Pro preview for multi-step architecture and research.",
      ar: "نسخة معاينة متقدمة للبحث المعمق والتصميم المعماري متعدد الخطوات.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: true,
  },
] as const satisfies readonly AIModelConfig[];

export type VerifiedModelConfig = (typeof AI_MODELS)[number];
export type VerifiedModelId = VerifiedModelConfig["id"];

export const DEFAULT_MODEL_ID: VerifiedModelId = "gemini-2.5-flash";

const MODEL_MAP = new Map<string, VerifiedModelConfig>(
  AI_MODELS.map((model) => [model.id, model]),
);

export function isAllowedModelId(id: string): id is VerifiedModelId {
  return MODEL_MAP.has(id);
}

export function findVerifiedModelById(
  id: string,
): VerifiedModelConfig | undefined {
  return MODEL_MAP.get(id);
}

export function getModelById(
  id: string | undefined | null,
): VerifiedModelConfig {
  if (id) {
    const match = MODEL_MAP.get(id);
    if (match) return match;
  }
  const fallback = MODEL_MAP.get(DEFAULT_MODEL_ID);
  if (!fallback) {
    throw new Error(`Default model "${DEFAULT_MODEL_ID}" is missing from AI_MODELS.`);
  }
  return fallback;
}
