/**
 * Multi-provider model catalog for ChatPhoton AI.
 *
 * Includes:
 *  1. Verified Google Gemini API models (`provider: "gemini"`, supporting native
 *     Google Search Grounding, modular function calling, and multimodal vision/PDFs).
 *  2. Cloud OpenAI-compatible models (`provider: "openai-compatible"`, hosted on
 *     external cloud inference APIs such as Unleashed, OpenRouter, Featherless, or RunPod;
 *     upstream model IDs are configurable via server environment variables).
 */

export type AIProviderId = "gemini" | "openai-compatible";

/** Subscription plan tier required to access the model (`free` or `pro`). */
export type ModelTier = "free" | "pro";

/** Functional capability / latency profile shown in the UI selector. */
export type ModelCapabilityCategory =
  | "fast"
  | "balanced"
  | "reasoning"
  | "preview";

export interface AIModelConfig {
  readonly id: string;
  readonly provider: AIProviderId;
  readonly label: string;
  readonly shortLabel: string;
  readonly tier: ModelTier;
  readonly category: ModelCapabilityCategory;
  readonly description: {
    readonly en: string;
    readonly ar: string;
  };
  readonly contextWindowLabel: string;
  readonly supportsVision: boolean;
  readonly supportsDocuments: boolean;
  readonly supportsThinking: boolean;
  /**
   * When `true`, local pre-flight prompt content moderation (`moderation.ts`) is
   * bypassed and prompts are forwarded directly to the cloud model while keeping
   * auth, rate limiting, Zod validation, daily quotas, and attachment security active.
   */
  readonly uncensored?: boolean;
  readonly isDefault?: boolean;
}

const AI_MODELS_CATALOG = [
  {
    id: "gemini-3.5-flash-lite",
    provider: "gemini",
    label: "Gemini 3.5 Flash-Lite",
    shortLabel: "3.5 Lite",
    tier: "free",
    category: "fast",
    description: {
      en: "Ultra-low latency responses for quick drafts, summaries, and Q&A.",
      ar: "استجابة فائقة السرعة للمسودات السريعة والتلخيص والأسئلة المباشرة.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: false,
    isDefault: true,
  },
  {
    id: "gemini-3.5-flash",
    provider: "gemini",
    label: "Gemini 3.5 Flash",
    shortLabel: "3.5 Flash",
    tier: "free",
    category: "balanced",
    description: {
      en: "Balanced speed, live web search, and multimodal understanding.",
      ar: "توازن مثالي بين السرعة والبحث المباشر والفهم متعدد الوسائط.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: true,
  },
  {
    id: "gemini-3.1-flash-lite",
    provider: "gemini",
    label: "Gemini 3.1 Flash-Lite",
    shortLabel: "3.1 Lite",
    tier: "free",
    category: "fast",
    description: {
      en: "Lightweight high-throughput Gemini model for fast everyday tasks.",
      ar: "نموذج خفيف وعالي السرعة للمهام اليومية والمحادثات السريعة.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: false,
  },
  {
    id: "qwen-2.5-3b",
    provider: "openai-compatible",
    label: "Qwen 2.5 3B",
    shortLabel: "Qwen 3B",
    tier: "free",
    category: "fast",
    description: {
      en: "Fast everyday cloud model for concise chat, drafting, and coding.",
      ar: "نموذج سحابي سريع للمحادثات اليومية والصياغة السريعة والبرمجة.",
    },
    contextWindowLabel: "32K",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "qwen-2.5-3b-uncensored",
    provider: "openai-compatible",
    label: "Qwen 2.5 3B Uncensored",
    shortLabel: "Qwen 3B Direct",
    tier: "free",
    category: "fast",
    uncensored: true,
    description: {
      en: "Fast direct / abliterated 3B cloud model without local prompt filtering.",
      ar: "نموذج سحابي سريع ومباشر (غير مقيّد) للكتابة الحرة والحوار المباشر.",
    },
    contextWindowLabel: "32K",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "dolphin-2.9.3-12b",
    provider: "openai-compatible",
    label: "Dolphin 2.9.3 12B Uncensored",
    shortLabel: "Dolphin 12B",
    tier: "pro",
    category: "reasoning",
    uncensored: true,
    description: {
      en: "Flagship uncensored cloud model for deep creative writing and direct analysis.",
      ar: "النموذج السحابي الرائد غير المقيّد للكتابة الإبداعية المعمّقة والتحليل المباشر.",
    },
    contextWindowLabel: "32K",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "gemini-3.6-flash",
    provider: "gemini",
    label: "Gemini 3.6 Flash",
    shortLabel: "3.6 Flash",
    tier: "pro",
    category: "reasoning",
    description: {
      en: "High-capability Gemini Flash tuned for deeper reasoning and engineering.",
      ar: "إصدار متقدم من Gemini Flash للاستدلال المعمّق والبرمجة والتحليل.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: true,
  },
  {
    id: "gemini-3-flash-preview",
    provider: "gemini",
    label: "Gemini 3 Flash (Preview)",
    shortLabel: "3 Preview",
    tier: "pro",
    category: "preview",
    description: {
      en: "Preview Gemini model for multi-step analysis and research workflows.",
      ar: "نسخة معاينة متقدمة للبحث والتحليل متعدد الخطوات.",
    },
    contextWindowLabel: "1M",
    supportsVision: true,
    supportsDocuments: true,
    supportsThinking: true,
  },
] as const satisfies readonly AIModelConfig[];

export type VerifiedModelId = (typeof AI_MODELS_CATALOG)[number]["id"];
export type VerifiedModelConfig = Omit<AIModelConfig, "id"> & {
  readonly id: VerifiedModelId;
};

export const AI_MODELS: readonly VerifiedModelConfig[] = AI_MODELS_CATALOG;

export const DEFAULT_MODEL_ID: VerifiedModelId = "gemini-3.5-flash-lite";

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

export function isProModel(model: Pick<AIModelConfig, "tier">): boolean {
  return model.tier === "pro";
}

export function isUncensoredModel(
  model: Pick<AIModelConfig, "uncensored">,
): boolean {
  return model.uncensored === true;
}
