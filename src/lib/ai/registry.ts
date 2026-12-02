import "server-only";

import {
  findVerifiedModelById,
  isAllowedModelId,
  type AIProviderId,
  type VerifiedModelConfig,
} from "@/config/models";
import { GeminiProvider } from "@/lib/ai/gemini-provider";
import { OpenAICompatibleProvider } from "@/lib/ai/openai-compatible-provider";
import type { AIProvider } from "@/lib/ai/types";

export type ModelResolutionResult =
  | {
      readonly ok: true;
      readonly model: VerifiedModelConfig;
      readonly provider: AIProvider;
    }
  | {
      readonly ok: false;
      readonly status: 400;
      readonly code: "UNKNOWN_MODEL";
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly status: 503;
      readonly code: "PROVIDER_NOT_CONFIGURED";
      readonly providerId: AIProviderId;
      readonly missingKeys: readonly string[];
      readonly message: string;
    };

const defaultProviders: Record<AIProviderId, AIProvider> = {
  gemini: new GeminiProvider(),
  "openai-compatible": new OpenAICompatibleProvider(),
};

export function getProviderById(
  providerId: AIProviderId,
  overrides?: Partial<Record<AIProviderId, AIProvider>>,
): AIProvider {
  return overrides?.[providerId] ?? defaultProviders[providerId];
}

/**
 * Strictly validates `modelId` against `src/config/models.ts`:
 *  - Rejects unknown or client-invented model identifiers with HTTP `400`.
 *  - Routes verified models to their server-only `AIProvider` implementation.
 *  - Reports `PROVIDER_NOT_CONFIGURED` (`503`) with missing env key names when
 *    API credentials are absent (never crashes builds or fakes responses).
 */
export function resolveModelProvider(
  modelId: string | undefined | null,
  providerOverrides?: Partial<Record<AIProviderId, AIProvider>>,
): ModelResolutionResult {
  const normalized = typeof modelId === "string" ? modelId.trim() : "";

  if (!normalized || !isAllowedModelId(normalized)) {
    return {
      ok: false,
      status: 400,
      code: "UNKNOWN_MODEL",
      message: `Unsupported or unverified AI model identifier.`,
    };
  }

  const verifiedModel = findVerifiedModelById(normalized);
  if (!verifiedModel) {
    return {
      ok: false,
      status: 400,
      code: "UNKNOWN_MODEL",
      message: "Unsupported or unverified AI model identifier.",
    };
  }

  const provider = getProviderById(verifiedModel.provider, providerOverrides);

  if (!provider.isConfigured(verifiedModel.id)) {
    const missingKeys = provider.getMissingEnvKeys(verifiedModel.id);
    return {
      ok: false,
      status: 503,
      code: "PROVIDER_NOT_CONFIGURED",
      providerId: provider.id,
      missingKeys,
      message:
        missingKeys.length > 0
          ? `AI provider "${provider.id}" is not configured yet. Add ${missingKeys.join(", ")} to .env.local and restart the server.`
          : `AI provider "${provider.id}" is not configured on the server.`,
    };
  }

  return {
    ok: true,
    model: verifiedModel,
    provider,
  };
}
