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
  it("exposes verified Gemini and cloud OpenAI-compatible models with unique IDs", () => {
    expect(AI_MODELS.length).toBeGreaterThanOrEqual(8);
    const ids = new Set<string>();

    for (const model of AI_MODELS) {
      expect(["gemini", "openai-compatible"]).toContain(model.provider);
      expect(["free", "pro"]).toContain(model.tier);
      expect(model.id.trim().length).toBeGreaterThan(0);
      expect(ids.has(model.id)).toBe(false);
      ids.add(model.id);
    }

    // Verify the 3 cloud models and their exact tier + uncensored flags
    const qwenFree = findVerifiedModelById("qwen-2.5-3b");
    expect(qwenFree?.provider).toBe("openai-compatible");
    expect(qwenFree?.tier).toBe("free");
    expect(isUncensoredModel(qwenFree!)).toBe(false);

    const qwenUncensored = findVerifiedModelById("qwen-2.5-3b-uncensored");
    expect(qwenUncensored?.provider).toBe("openai-compatible");
    expect(qwenUncensored?.tier).toBe("free");
    expect(isUncensoredModel(qwenUncensored!)).toBe(true);

    const dolphin12b = findVerifiedModelById("dolphin-2.9.3-12b");
    expect(dolphin12b?.provider).toBe("openai-compatible");
    expect(dolphin12b?.tier).toBe("pro");
    expect(isProModel(dolphin12b!)).toBe(true);
    expect(isUncensoredModel(dolphin12b!)).toBe(true);

    // Verify Gemini Flash stays free and Gemini Pro is pro-gated
    expect(findVerifiedModelById("gemini-2.5-flash")?.tier).toBe("free");
    expect(findVerifiedModelById("gemini-2.5-pro")?.tier).toBe("pro");
    expect(findVerifiedModelById("gemini-3.1-pro-preview")?.tier).toBe("pro");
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
