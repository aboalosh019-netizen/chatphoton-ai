import { describe, expect, it } from "vitest";

import { AI_MODELS, DEFAULT_MODEL_ID } from "@/config/models";
import { PLAN_LIMITS, TRIAL_LIMITS } from "@/config/plans";
import {
  ARTIFACT_REPAIR_LANGUAGES,
  ARTIFACT_REPAIR_LOCALES,
  artifactRepairRequestSchema,
  MAX_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS,
  MAX_ARTIFACT_REPAIR_CODE_CHARS,
  MAX_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS,
  MAX_ARTIFACT_REPAIR_ERRORS,
  MAX_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS,
  MAX_ARTIFACT_REPAIR_MODEL_ID_CHARS,
  MIN_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS,
  MIN_ARTIFACT_REPAIR_CODE_CHARS,
  MIN_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS,
  MIN_ARTIFACT_REPAIR_ERRORS,
  MIN_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS,
} from "@/lib/validation/artifact-repair";

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <button id="go">Run</button>
  <script>
    document.getElementById("go").addEventListener("click", () => {
      runMissingAction();
    });
  </script>
</body>
</html>`;

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <circle cx="60" cy="60" r="48" fill="#4f46e5" />
</svg>`;

describe("artifactRepairRequestSchema", () => {
  it("accepts valid html, htm, and svg repair payloads across active models and locales", () => {
    expect(ARTIFACT_REPAIR_LANGUAGES).toEqual(["html", "htm", "svg"]);
    expect(ARTIFACT_REPAIR_LOCALES).toEqual(["en", "ar"]);

    for (const language of ARTIFACT_REPAIR_LANGUAGES) {
      for (const model of AI_MODELS) {
        const parsed = artifactRepairRequestSchema.safeParse({
          model: model.id,
          language,
          code: language === "svg" ? SAMPLE_SVG : SAMPLE_HTML,
          errors: ["ReferenceError: runMissingAction is not defined at about:srcdoc:61:7"],
          locale: "ar",
        });

        expect(parsed.success).toBe(true);
        if (parsed.success) {
          expect(parsed.data.model).toBe(model.id);
          expect(parsed.data.language).toBe(language);
          expect(parsed.data.locale).toBe("ar");
        }
      }
    }
  });

  it("defaults omitted locale to 'en' and preserves exact whitespace in code", () => {
    const paddedCode = "\n  <div>Hello</div>  \r\n";
    const parsed = artifactRepairRequestSchema.safeParse({
      model: `  ${DEFAULT_MODEL_ID}  `,
      language: "htm",
      code: paddedCode,
      errors: ["TypeError: Cannot read properties of null"],
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.model).toBe(DEFAULT_MODEL_ID);
      expect(parsed.data.locale).toBe("en");
      expect(parsed.data.code).toBe(paddedCode);
    }
  });

  it("rejects unknown fields", () => {
    const parsed = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "html",
      code: SAMPLE_HTML,
      errors: ["SyntaxError: Unexpected token"],
      locale: "en",
      unexpectedFlag: true,
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects client-supplied identity, plan, quota, role, and privilege fields", () => {
    const forbiddenFields: ReadonlyArray<readonly [string, unknown]> = [
      ["user_id", "00000000-0000-4000-8000-000000000001"],
      ["userId", "00000000-0000-4000-8000-000000000001"],
      ["plan", "pro"],
      ["quota", 9999],
      ["remainingQuota", 9999],
      ["role", "admin"],
      ["isAdmin", true],
      ["allowProModels", true],
      ["trial", { status: "active", messagesRemaining: 10 }],
    ];

    for (const [key, value] of forbiddenFields) {
      const parsed = artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: SAMPLE_HTML,
        errors: ["ReferenceError: x is not defined"],
        [key]: value,
      });

      expect(parsed.success, `Expected forbidden field '${key}' to be rejected`).toBe(
        false,
      );
    }
  });

  it("rejects invalid, empty, oversized, or inactive model IDs", () => {
    const invalidModels = [
      "",
      "   ",
      "gpt-99-invented",
      "gemini-3.5-flash", // inactive in ACTIVE_MODEL_IDS
      "deepseek-v3", // inactive in ACTIVE_MODEL_IDS
      "a".repeat(MAX_ARTIFACT_REPAIR_MODEL_ID_CHARS + 1),
    ];

    for (const badModel of invalidModels) {
      const parsed = artifactRepairRequestSchema.safeParse({
        model: badModel,
        language: "html",
        code: SAMPLE_HTML,
        errors: ["Error: test"],
      });
      expect(parsed.success, `Expected model '${badModel}' to fail`).toBe(false);
    }
  });

  it("rejects invalid languages and locales", () => {
    for (const badLanguage of ["", "HTML", "SVG", "javascript", "js", "tsx", "css", "markdown"]) {
      const parsed = artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: badLanguage,
        code: SAMPLE_HTML,
        errors: ["Error: test"],
      });
      expect(parsed.success).toBe(false);
    }

    for (const badLocale of ["", "EN", "AR", "fr", "es", null, 123]) {
      const parsed = artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: SAMPLE_HTML,
        errors: ["Error: test"],
        locale: badLocale,
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("rejects empty code, whitespace-only code, and NUL bytes anywhere in code", () => {
    for (const badCode of [
      "",
      "   ",
      "\n\t\r\n",
      "\u0000",
      "<div>hello\u0000world</div>",
      "\u0000<svg></svg>",
    ]) {
      const parsed = artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: badCode,
        errors: ["Error: test"],
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("enforces code transport size boundaries independently of conversational input limits", () => {
    // Verify existing conversational limits remain untouched and distinct.
    expect(TRIAL_LIMITS.maxInputChars).toBe(700);
    expect(PLAN_LIMITS.free.maxInputChars).toBe(1_000);
    expect(PLAN_LIMITS.pro.maxInputChars).toBe(4_000);
    expect(MAX_ARTIFACT_REPAIR_CODE_CHARS).toBeGreaterThan(PLAN_LIMITS.pro.maxInputChars);

    const minValid = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "html",
      code: "x".repeat(MIN_ARTIFACT_REPAIR_CODE_CHARS),
      errors: ["Error: min boundary"],
    });
    expect(minValid.success).toBe(true);

    const aboveComposerCapValid = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "html",
      code: "<div>item</div>\n".repeat(600), // 9,600 chars (> 4,000 composer limit)
      errors: ["Error: large artifact"],
    });
    expect(aboveComposerCapValid.success).toBe(true);

    const atLimitValid = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "svg",
      code: "a".repeat(MAX_ARTIFACT_REPAIR_CODE_CHARS),
      errors: ["Error: max boundary"],
    });
    expect(atLimitValid.success).toBe(true);

    const beyondLimitInvalid = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "svg",
      code: "a".repeat(MAX_ARTIFACT_REPAIR_CODE_CHARS + 1),
      errors: ["Error: over max boundary"],
    });
    expect(beyondLimitInvalid.success).toBe(false);
  });

  it("rejects empty error arrays, empty/whitespace error entries, and NUL bytes in errors", () => {
    expect(
      artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: SAMPLE_HTML,
        errors: [],
      }).success,
    ).toBe(false);

    for (const badEntry of ["", "   ", "\n\t", "Error:\u0000bad"]) {
      expect(
        artifactRepairRequestSchema.safeParse({
          model: DEFAULT_MODEL_ID,
          language: "html",
          code: SAMPLE_HTML,
          errors: [badEntry],
        }).success,
      ).toBe(false);
    }
  });

  it("enforces per-entry error length and error count boundaries", () => {
    expect(MIN_ARTIFACT_REPAIR_ERRORS).toBe(1);
    expect(MIN_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS).toBe(1);

    const oneCharError = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "html",
      code: SAMPLE_HTML,
      errors: ["E"],
    });
    expect(oneCharError.success).toBe(true);

    const maxEntryError = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "html",
      code: SAMPLE_HTML,
      errors: ["E".repeat(MAX_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS)],
    });
    expect(maxEntryError.success).toBe(true);

    const overMaxEntryError = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "html",
      code: SAMPLE_HTML,
      errors: ["E".repeat(MAX_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS + 1)],
    });
    expect(overMaxEntryError.success).toBe(false);

    const atMaxCount = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "html",
      code: SAMPLE_HTML,
      errors: Array.from(
        { length: MAX_ARTIFACT_REPAIR_ERRORS },
        (_, idx) => `Error #${idx + 1}`,
      ),
    });
    expect(atMaxCount.success).toBe(true);

    const overMaxCount = artifactRepairRequestSchema.safeParse({
      model: DEFAULT_MODEL_ID,
      language: "html",
      code: SAMPLE_HTML,
      errors: Array.from(
        { length: MAX_ARTIFACT_REPAIR_ERRORS + 1 },
        (_, idx) => `Error #${idx + 1}`,
      ),
    });
    expect(overMaxCount.success).toBe(false);
  });

  it("validates optional paired idempotencyKey and attemptToken matching Migration 006 constraints", () => {
    const minKey = "k".repeat(MIN_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS);
    const maxKey = "K".repeat(MAX_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS);
    const minToken = "t".repeat(MIN_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS);
    const maxToken = "T".repeat(MAX_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS);

    expect(
      artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: SAMPLE_HTML,
        errors: ["Error: test"],
        idempotencyKey: minKey,
        attemptToken: minToken,
      }).success,
    ).toBe(true);

    expect(
      artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: SAMPLE_HTML,
        errors: ["Error: test"],
        idempotencyKey: maxKey,
        attemptToken: maxToken,
      }).success,
    ).toBe(true);

    expect(
      artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: SAMPLE_HTML,
        errors: ["Error: test"],
        idempotencyKey: "repair:11111111-2222-4333-8444-555555555555",
        attemptToken: "abcdef0123456789_.:-".repeat(2),
      }).success,
    ).toBe(true);

    // Unpaired key or token must be rejected
    expect(
      artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: SAMPLE_HTML,
        errors: ["Error: test"],
        idempotencyKey: minKey,
      }).success,
    ).toBe(false);

    expect(
      artifactRepairRequestSchema.safeParse({
        model: DEFAULT_MODEL_ID,
        language: "html",
        code: SAMPLE_HTML,
        errors: ["Error: test"],
        attemptToken: minToken,
      }).success,
    ).toBe(false);

    // Out-of-bounds, padded whitespace, or disallowed chars must be rejected
    for (const [badKey, badToken] of [
      ["too-short", minToken],
      ["k".repeat(MAX_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS + 1), minToken],
      [` ${minKey}`, minToken],
      [`${minKey} `, minToken],
      ["repair/with/slashes/1234", minToken],
      [minKey, "short-token"],
      [minKey, "t".repeat(MAX_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS + 1)],
      [minKey, ` ${minToken}`],
      [minKey, `${"a".repeat(30)} bad!`],
    ]) {
      expect(
        artifactRepairRequestSchema.safeParse({
          model: DEFAULT_MODEL_ID,
          language: "html",
          code: SAMPLE_HTML,
          errors: ["Error: test"],
          idempotencyKey: badKey,
          attemptToken: badToken,
        }).success,
      ).toBe(false);
    }
  });
});
