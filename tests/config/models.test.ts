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
  it("exposes strictly the active Gemini Free and Venice Uncensored 1.2 Pro models with unique IDs", () => {
    expect(AI_MODELS).toHaveLength(2);
    expect(AI_MODELS.map((model) => model.id)).toEqual([
      "gemini-3.5-flash-lite",
      "venice-uncensored-1-2",
    ]);

    const ids = new Set<string>();

    for (const model of AI_MODELS) {
      expect(["gemini", "openai-compatible"]).toContain(model.provider);
      expect(["free", "pro"]).toContain(model.tier);
      expect(model.id.trim().length).toBeGreaterThan(0);
      expect(ids.has(model.id)).toBe(false);
      ids.add(model.id);
    }

    // Verify Gemini 3.5 Flash-Lite active Free default model flags
    const geminiFree = findVerifiedModelById("gemini-3.5-flash-lite");
    expect(geminiFree).toBeDefined();
    expect(geminiFree?.provider).toBe("gemini");
    expect(geminiFree?.tier).toBe("free");
    expect(isProModel(geminiFree!)).toBe(false);
    expect(isUncensoredModel(geminiFree!)).toBe(false);
    expect(geminiFree?.supportsVision).toBe(true);
    expect(geminiFree?.supportsDocuments).toBe(true);
    expect(geminiFree?.contextWindowLabel).toBe("1M");
    expect(geminiFree?.isDefault).toBe(true);

    // Verify Venice Uncensored 1.2 Pro-only + uncensored + vision + 128K flags
    const venice = findVerifiedModelById("venice-uncensored-1-2");
    expect(venice).toBeDefined();
    expect(venice?.provider).toBe("openai-compatible");
    expect(venice?.tier).toBe("pro");
    expect(isProModel(venice!)).toBe(true);
    expect(isUncensoredModel(venice!)).toBe(true);
    expect(venice?.supportsVision).toBe(true);
    expect(venice?.contextWindowLabel).toBe("128K");

    // Verify inactive UnleashedAPI and legacy Gemini/cloud models remain hidden
    for (const inactiveId of [
      "deepseek-v4.1-flash-abliterated",
      "deepseek-v4.1-flash-fast",
      "minimax-m3.1-flash",
      "gemini-3.5-flash",
      "qwen-2.5-3b",
      "qwen-2.5-72b",
      "gemini-3.6-flash",
      "dolphin-2.9.3-12b",
    ]) {
      expect(isAllowedModelId(inactiveId)).toBe(false);
      expect(findVerifiedModelById(inactiveId)).toBeUndefined();
    }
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
