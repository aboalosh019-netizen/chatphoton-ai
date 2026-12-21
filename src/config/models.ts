/**
 * Multi-provider model catalog for ChatPhoton AI.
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
  readonly realModelName?: string;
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
  readonly uncensored?: boolean;
  readonly isDefault?: boolean;
  /**
   * Whether chats on this model can run request-scoped function tools (e.g. an
   * attached GitHub repository). Derived from the provider when omitted.
   */
  readonly supportsScopedTools?: boolean;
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
    id: "deepseek-v3",
    provider: "openai-compatible",
    label: "Photon Ultra",
    shortLabel: "Photon Ultra",
    realModelName: "Nvidia Nemotron 3 Ultra 550B",
    tier: "free",
    category: "reasoning",
    description: {
      en: "High-capacity flagship cloud model for complex tasks, Arabic, and coding.",
      ar: "نموذج سحابي ضخم للمهام المعقدة والبرمجة واللغة العربية.",
    },
    contextWindowLabel: "128K",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "nemotron-3-ultra-550b",
    provider: "openai-compatible",
    label: "Nemotron 3 Ultra",
    shortLabel: "Nemotron Ultra",
    realModelName: "NVIDIA Nemotron 3 Ultra 550B A55B",
    tier: "free",
    category: "reasoning",
    description: {
      en: "NVIDIA's flagship reasoning model for complex analysis, long documents, and full-project coding.",
      ar: "نموذج NVIDIA الرائد للاستدلال والتحليل المعقد والمستندات الطويلة وبناء المشاريع البرمجية.",
    },
    contextWindowLabel: "1M",
    supportsVision: false,
    supportsDocuments: true,
    supportsThinking: true,
  },
  {
    id: "qwen-2.5-3b",
    provider: "openai-compatible",
    label: "Photon Flash",
    shortLabel: "Photon Flash",
    realModelName: "Baidu ERNIE 5.5 Flash",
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
    label: "Photon Spark",
    shortLabel: "Photon Spark",
    realModelName: "Recursive Flint v1.0",
    tier: "free",
    category: "fast",
    description: {
      en: "Lightweight cloud model for quick answers and creative drafting.",
      ar: "نموذج سحابي خفيف وسريع للإجابات المباشرة والصياغة الإبداعية.",
    },
    contextWindowLabel: "32K",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "venice-uncensored-1-2",
    provider: "openai-compatible",
    label: "Venice Uncensored 1.2",
    shortLabel: "Venice 1.2",
    realModelName: "Venice Uncensored 1.2",
    tier: "pro",
    category: "balanced",
    uncensored: true,
    description: {
      en: "Direct, uncensored multimodal intelligence with vision support and zero content filtering.",
      ar: "نموذج Venice غير المقيّد (إصدار 1.2) يدعم تحليل الصور والإجابات المباشرة والحرة بدون فلاتر.",
    },
    contextWindowLabel: "128K",
    supportsVision: true,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "qwen-2.5-72b",
    provider: "openai-compatible",
    label: "Photon Reasoning",
    shortLabel: "Photon Reasoning",
    realModelName: "Nvidia Nemotron 3 Nano 30B",
    tier: "pro",
    category: "reasoning",
    description: {
      en: "Reasoning-focused cloud model for structured analysis and coding.",
      ar: "نموذج استدلالي مخصص للتحليل المنظم والبرمجة وحل المشكلات.",
    },
    contextWindowLabel: "32K",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "hermes-3-70b-uncensored",
    provider: "openai-compatible",
    label: "Photon Max",
    shortLabel: "Photon Max",
    realModelName: "Nvidia Nemotron 3 Ultra 550B",
    tier: "pro",
    category: "reasoning",
    description: {
      en: "Flagship high-intelligence cloud model for deep analysis and engineering.",
      ar: "نموذج سحابي فائق الذكاء للتحليل المعمّق والبرمجة المتقدمة.",
    },
    contextWindowLabel: "128K",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "dolphin-venice-24b",
    provider: "openai-compatible",
    label: "Photon Lightning",
    shortLabel: "Photon Lightning",
    realModelName: "Nvidia Nemotron 3.5 Lightning",
    tier: "pro",
    category: "fast",
    description: {
      en: "Ultra-fast balanced cloud model for smooth conversations and writing.",
      ar: "نموذج سحابي فائق السرعة للمحادثات السلسة والكتابة اليومية.",
    },
    contextWindowLabel: "64K",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "dolphin-2.9.3-12b",
    provider: "openai-compatible",
    label: "Photon Auto",
    shortLabel: "Photon Auto",
    realModelName: "OpenRouter Auto Free",
    tier: "pro",
    category: "balanced",
    description: {
      en: "Smart router that automatically selects the best available cloud model.",
      ar: "موجّه ذكي يختار تلقائياً أفضل نموذج سحابي متاح وسريع حالياً.",
    },
    contextWindowLabel: "64K",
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
  {
    id: "deepseek-v4.1-flash-abliterated",
    provider: "openai-compatible",
    label: "Photon Uncensored",
    shortLabel: "Photon Uncensored",
    realModelName: "DeepSeek V4.1 Flash Abliterated",
    tier: "free",
    category: "balanced",
    uncensored: true,
    description: {
      en: "Uncensored abliterated DeepSeek V4.1 Flash for direct, unrestricted answers.",
      ar: "نموذج مكسور القيود (DeepSeek V4.1) للإجابات المباشرة والكتابة الحرة بدون فلاتر.",
    },
    contextWindowLabel: "1M",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "deepseek-v4.1-flash-fast",
    provider: "openai-compatible",
    label: "Photon Turbo",
    shortLabel: "Photon Turbo",
    realModelName: "DeepSeek V4.1 Flash Fast",
    tier: "free",
    category: "fast",
    description: {
      en: "High-speed DeepSeek V4.1 Flash for rapid coding, Arabic chat, and drafting.",
      ar: "نموذج سريع جداً للبرمجة والمحادثات العربية والصياغة الفورية.",
    },
    contextWindowLabel: "1M",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
  {
    id: "minimax-m3.1-flash",
    provider: "openai-compatible",
    label: "Photon Nova",
    shortLabel: "Photon Nova",
    realModelName: "MiniMax M3.1 Flash",
    tier: "free",
    category: "fast",
    description: {
      en: "Fast MiniMax M3.1 Flash model for everyday conversations and writing.",
      ar: "نموذج MiniMax سريع وسلس للمحادثات اليومية والكتابة الإبداعية.",
    },
    contextWindowLabel: "1M",
    supportsVision: false,
    supportsDocuments: false,
    supportsThinking: false,
  },
] as const satisfies readonly AIModelConfig[];

export type VerifiedModelId = (typeof AI_MODELS_CATALOG)[number]["id"];
export type VerifiedModelConfig = Omit<AIModelConfig, "id" | "supportsScopedTools"> & {
  readonly id: VerifiedModelId;
  /** Request-scoped tool support (connector tools). Always resolved for verified models. */
  readonly supportsScopedTools: boolean;
};

/** Providers whose server adapters execute request-scoped function tools. */
const SCOPED_TOOL_PROVIDERS: ReadonlySet<AIProviderId> = new Set<AIProviderId>(["gemini"]);

function resolveSupportsScopedTools(model: AIModelConfig): boolean {
  return model.supportsScopedTools ?? SCOPED_TOOL_PROVIDERS.has(model.provider);
}

const ACTIVE_MODEL_IDS = new Set<VerifiedModelId>([
  "gemini-3.5-flash-lite",
  "nemotron-3-ultra-550b",
]);

export const AI_MODELS: readonly VerifiedModelConfig[] = AI_MODELS_CATALOG.filter(
  (model) => ACTIVE_MODEL_IDS.has(model.id),
).map((model) => ({
  ...model,
  supportsScopedTools: resolveSupportsScopedTools(model),
}));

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

/** True when the model can run request-scoped (connector) tools. */
export function modelSupportsScopedTools(
  model: Pick<VerifiedModelConfig, "supportsScopedTools">,
): boolean {
  return model.supportsScopedTools === true;
}

export function isProModel(model: Pick<AIModelConfig, "tier">): boolean {
  return model.tier === "pro";
}

export function isUncensoredModel(
  model: Pick<AIModelConfig, "uncensored">,
): boolean {
  return model.uncensored === true;
}
