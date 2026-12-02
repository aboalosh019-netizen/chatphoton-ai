import { describe, expect, it } from "vitest";

import {
  AI_MODELS,
  DEFAULT_MODEL_ID,
  findVerifiedModelById,
  getModelById,
  isAllowedModelId,
  isProModel,
  isUncensoredModel,
} from "@/config/models";

describe("ChatPhoton AI multi-provider model registry", () => {
  it("exposes verified Gemini, cloud, and Venice Uncensored 1.2 models with unique IDs", () => {
    expect(AI_MODELS.length).toBeGreaterThanOrEqual(8);
    const ids = new Set<string>();

    for (const model of AI_MODELS) {
      expect(["gemini", "openai-compatible"]).toContain(model.provider);
      expect(["free", "pro"]).toContain(model.tier);
      expect(model.id.trim().length).toBeGreaterThan(0);
      expect(ids.has(model.id)).toBe(false);
      ids.add(model.id);
    }

    // Verify Venice Uncensored 1.2 Pro-only + uncensored + vision + 128K flags
    const venice = findVerifiedModelById("venice-uncensored-1-2");
    expect(venice).toBeDefined();
    expect(venice?.provider).toBe("openai-compatible");
    expect(venice?.tier).toBe("pro");
    expect(isProModel(venice!)).toBe(true);
    expect(isUncensoredModel(venice!)).toBe(true);
    expect(venice?.supportsVision).toBe(true);
    expect(venice?.contextWindowLabel).toBe("128K");

    // Verify the 3 UnleashedAPI models remain hidden
    expect(isAllowedModelId("deepseek-v4.1-flash-abliterated")).toBe(false);
    expect(isAllowedModelId("deepseek-v4.1-flash-fast")).toBe(false);
    expect(isAllowedModelId("minimax-m3.1-flash")).toBe(false);

    // Verify Free vs Pro Gemini & cloud models
    expect(findVerifiedModelById("gemini-3.5-flash-lite")?.tier).toBe("free");
    expect(findVerifiedModelById("gemini-3.5-flash")?.tier).toBe("free");
    expect(findVerifiedModelById("qwen-2.5-3b")?.tier).toBe("free");
    expect(findVerifiedModelById("gemini-3.6-flash")?.tier).toBe("pro");
    expect(findVerifiedModelById("dolphin-2.9.3-12b")?.tier).toBe("pro");
  });

  it("includes DEFAULT_MODEL_ID in AI_MODELS", () => {
    expect(isAllowedModelId(DEFAULT_MODEL_ID)).toBe(true);
    expect(getModelById(DEFAULT_MODEL_ID).id).toBe(DEFAULT_MODEL_ID);
  });

  it("rejects unknown or invented model identifiers", () => {
    expect(isAllowedModelId("gpt-99-invented")).toBe(false);
    expect(isAllowedModelId("")).toBe(false);
    expect(getModelById("unknown-model").id).toBe(DEFAULT_MODEL_ID);
    expect(getModelById(undefined).id).toBe(DEFAULT_MODEL_ID);
  });
});
