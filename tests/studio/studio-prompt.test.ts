import { describe, expect, it } from "vitest";

import { estimateTokens } from "@/lib/ai/token-estimator";
import { buildNexaSystemInstruction } from "@/lib/ai/types";
import {
  STUDIO_SYSTEM_INSTRUCTION,
  getStudioSystemInstruction,
} from "@/lib/studio/prompt";

const STUDIO_RULE_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  // (1) Complete runnable single-file HTML, zero placeholders/omissions
  ["single-file HTML doctype through closing tag", /<!DOCTYPE html>.*<\/html>/i],
  ["zero placeholders / ellipses / rest-of-code omissions", /placeholders.*ellipses.*\/\/ rest of code/i],
  ["Core v1 fallback for large builds", /Core v1/],
  // (2) No external network fetches/assets/CDNs/fonts/icons/images; inline SVGs; conditional Tailwind; no tailwind.config
  ["no external fetches/assets/CDNs", /No external fetches\/assets.*CDNs/i],
  ["no script src or link href tags", /<script src>.*<link href>/i],
  ["no Google Fonts, FontAwesome, Lucide, or external images under CSP", /Google Fonts.*FontAwesome.*Lucide.*external images.*CSP/i],
  ["inline SVG icons", /inline SVG icons/i],
  ["conditional Tailwind with inline CSS fallback and no tailwind.config", /Tailwind only if preview provides it.*inline CSS.*never tailwind\.config/i],
  // (3) DOMContentLoaded, null checks, window.Chart guard + inline fallback + .destroy()
  ["DOMContentLoaded wrapper and DOM null-checks", /DOMContentLoaded.*null-check DOM/i],
  ["window.Chart guard with inline fallback and .destroy() cleanup", /window\.Chart.*inline fallback.*\.destroy\(\)/i],
  // (4) No alert/confirm/prompt dialogs
  ["no alert(), confirm(), or prompt() dialogs", /alert\(\).*confirm\(\).*prompt\(\).*inline UI/i],
  // (5) Arabic RTL and mobile horizontal overflow prevention
  ["Arabic RTL html tag and mobile horizontal overflow guard", /<html lang="ar" dir="rtl">.*mobile horizontal overflow/i],
  // (6) Minimal prose outside HTML block
  ["minimal 1-2 sentence prose outside HTML block", /prose outside HTML.*1-2 short sentences/i],
];

describe("Studio-only system prompt isolation", () => {
  it("keeps STUDIO_SYSTEM_INSTRUCTION concise within 120–180 tokens", () => {
    const { tokens } = estimateTokens(STUDIO_SYSTEM_INSTRUCTION);
    expect(tokens).toBeGreaterThanOrEqual(120);
    expect(tokens).toBeLessThanOrEqual(180);
  });

  it("includes every Studio-specific rule only in Studio mode and never in normal chat", () => {
    const customPreference = "Be concise and structured.";

    const studioPrompt = buildNexaSystemInstruction(
      customPreference,
      true,
      getStudioSystemInstruction(true),
    );
    const normalPrompt = buildNexaSystemInstruction(
      customPreference,
      true,
      getStudioSystemInstruction(false),
    );
    const baselineNormalPrompt = buildNexaSystemInstruction(
      customPreference,
      true,
    );

    expect(getStudioSystemInstruction(false)).toBeUndefined();
    expect(normalPrompt).toBe(baselineNormalPrompt);
    expect(studioPrompt).toContain(STUDIO_SYSTEM_INSTRUCTION);
    expect(normalPrompt).not.toContain(STUDIO_SYSTEM_INSTRUCTION);
    expect(normalPrompt).not.toContain("Trusted system instruction:");
    expect(studioPrompt).toContain("Trusted system instruction:");

    for (const [label, pattern] of STUDIO_RULE_PATTERNS) {
      expect(studioPrompt, `Studio prompt missing: ${label}`).toMatch(pattern);
      expect(normalPrompt, `Normal prompt leaked: ${label}`).not.toMatch(pattern);
    }
  });

  it("keeps default normal chat prompt without custom preferences or tools completely untouched", () => {
    const studioPrompt = buildNexaSystemInstruction(
      undefined,
      false,
      getStudioSystemInstruction(true),
    );
    const normalPrompt = buildNexaSystemInstruction(
      undefined,
      false,
      getStudioSystemInstruction(false),
    );

    expect(normalPrompt).toBe(buildNexaSystemInstruction());
    expect(studioPrompt).not.toBe(normalPrompt);
    expect(studioPrompt).toContain("Project Builder");
    expect(normalPrompt).not.toContain("Project Builder");
    expect(normalPrompt).not.toContain("DOMContentLoaded");
    expect(normalPrompt).not.toContain("window.Chart");
    expect(normalPrompt).not.toContain("tailwind.config");
    expect(normalPrompt).not.toContain('lang="ar" dir="rtl"');
  });
});
