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
  it("exposes strictly the active Gemini Free and Nemotron 3 Ultra Free models with unique IDs", () => {
    expect(AI_MODELS).toHaveLength(2);
    expect(AI_MODELS.map((model) => model.id)).toEqual([
      "gemini-3.5-flash-lite",
      "nemotron-3-ultra-550b",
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

    // Verify NVIDIA Nemotron 3 Ultra free reasoning model flags
    const nemotron = findVerifiedModelById("nemotron-3-ultra-550b");
    expect(nemotron).toBeDefined();
    expect(nemotron?.provider).toBe("openai-compatible");
    expect(nemotron?.tier).toBe("free");
    expect(nemotron?.category).toBe("reasoning");
    expect(isProModel(nemotron!)).toBe(false);
    expect(isUncensoredModel(nemotron!)).toBe(false);
    expect(nemotron?.supportsVision).toBe(false);
    expect(nemotron?.supportsDocuments).toBe(true);
    expect(nemotron?.supportsThinking).toBe(true);
    expect(nemotron?.contextWindowLabel).toBe("1M");

    // Verify inactive UnleashedAPI and legacy Gemini/cloud models remain hidden
    for (const inactiveId of [
      "venice-uncensored-1-2",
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
