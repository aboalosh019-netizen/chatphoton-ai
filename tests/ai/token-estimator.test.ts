import { describe, expect, it } from "vitest";

import {
  addDraftTokens,
  estimateContextBudget,
  estimateTokens,
  FALLBACK_CONTEXT_WINDOW,
  parseContextWindow,
  parseContextWindowLabel,
  resolveEffectiveContextBudget,
} from "@/lib/ai/token-estimator";

describe("estimateTokens", () => {
  it("returns zero for empty text", () => {
    expect(estimateTokens("")).toEqual({ tokens: 0, chars: 0 });
  });

  it("counts Arabic at ~1.8 chars/token", () => {
    expect(estimateTokens("مرحبا بالعالم").tokens).toBe(
      Math.ceil(11 / 1.8) + Math.ceil(1 / 4),
    );
  });

  it("treats smart punctuation and NBSP as standard ~4 chars/token text", () => {
    const text = "—…“”‘’  "; // 8 chars
    expect(estimateTokens(text).tokens).toBe(2);
  });

  it("counts emoji as ~2 tokens each", () => {
    expect(estimateTokens("😀😀😀").tokens).toBe(6);
  });

  it("does not inflate Latin text with smart punctuation", () => {
    expect(estimateTokens("Hello — world…").tokens).toBe(Math.ceil(14 / 4));
  });
});

describe("parseContextWindow", () => {
  it.each([
    ["128K", 128_000],
    ["1M", 1_000_000],
    ["1.5M", 1_500_000],
    ["1,000K", 1_000_000],
    ["128k tokens", 128_000],
    ["131072", 131_072],
    ["1M+", 1_000_000],
  ])("parses %s", (label, expected) => {
    expect(parseContextWindow(label)).toBe(expected);
  });

  it("returns null for unparseable labels and falls back explicitly", () => {
    expect(parseContextWindow("big")).toBeNull();
    expect(parseContextWindow("0K")).toBeNull();
    expect(parseContextWindowLabel("big")).toBe(FALLBACK_CONTEXT_WINDOW);
  });
});

describe("resolveEffectiveContextBudget", () => {
  it("caps the model window at the plan ceiling", () => {
    expect(resolveEffectiveContextBudget("1M", 4_000)).toBe(4_000);
    expect(resolveEffectiveContextBudget("32K", 8_000)).toBe(8_000);
  });

  it("keeps a smaller model window", () => {
    expect(resolveEffectiveContextBudget("2K", 8_000)).toBe(2_000);
  });
});

describe("addDraftTokens", () => {
  it("adds draft tokens to a history-only estimate", () => {
    const base = estimateContextBudget({
      draft: "",
      messages: [{ role: "user", content: "hello world" }],
      systemInstruction: "",
      modelContextWindow: 1_000,
    });
    const next = addDraftTokens(base, 100);
    expect(next.used).toBe(base.used + 100);
    expect(next.breakdown.draft).toBe(100);
    expect(next.percent).toBe(Math.round((next.used / 1_000) * 100));
    expect(addDraftTokens(base, 10_000).percent).toBe(100);
  });
});
