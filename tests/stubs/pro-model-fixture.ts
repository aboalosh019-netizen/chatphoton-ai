import type * as ModelsModule from "@/config/models";
import type { VerifiedModelConfig } from "@/config/models";

/**
 * Test-only Pro model fixture. No Pro model is currently active in the production
 * catalog, so Pro-gating tests re-activate this catalog entry through `vi.mock`.
 */
export const PRO_FIXTURE_MODEL: VerifiedModelConfig = {
  id: "venice-uncensored-1-2",
  provider: "openai-compatible",
  label: "Venice Uncensored 1.2",
  shortLabel: "Venice 1.2",
  realModelName: "Venice Uncensored 1.2",
  tier: "pro",
  category: "balanced",
  uncensored: true,
  description: { en: "Test Pro model.", ar: "نموذج اختبار." },
  contextWindowLabel: "128K",
  supportsVision: true,
  supportsDocuments: false,
  supportsThinking: false,
  supportsScopedTools: false,
};

type Models = typeof ModelsModule;

/** Returns the real `@/config/models` module with `PRO_FIXTURE_MODEL` added as active. */
export function withProFixtureModel(original: Models): Models {
  const models = [...original.AI_MODELS, PRO_FIXTURE_MODEL];
  const find = (id: string) =>
    id === PRO_FIXTURE_MODEL.id
      ? PRO_FIXTURE_MODEL
      : original.findVerifiedModelById(id);
  return {
    ...original,
    AI_MODELS: models,
    isAllowedModelId: ((id: string) =>
      id === PRO_FIXTURE_MODEL.id ||
      original.isAllowedModelId(id)) as Models["isAllowedModelId"],
    findVerifiedModelById: find,
    getModelById: (id) => (id ? find(id) : undefined) ?? original.getModelById(id),
  };
}
