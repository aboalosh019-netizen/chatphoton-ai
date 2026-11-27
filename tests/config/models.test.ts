import { describe, expect, it } from "vitest";

import {
  AI_MODELS,
  DEFAULT_MODEL_ID,
  getModelById,
  isAllowedModelId,
} from "@/config/models";

describe("Gemini model registry", () => {
  it("exposes verified non-empty Gemini model identifiers", () => {
    expect(AI_MODELS.length).toBeGreaterThanOrEqual(4);
    const ids = new Set<string>();

    for (const model of AI_MODELS) {
      expect(model.provider).toBe("gemini");
      expect(model.id).toMatch(/^gemini-[0-9]/);
      expect(ids.has(model.id)).toBe(false);
      ids.add(model.id);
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
