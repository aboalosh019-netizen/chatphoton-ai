import { z } from "zod";

import type { Locale } from "@/config/i18n";
import { isAllowedModelId, type VerifiedModelId } from "@/config/models";

/**
 * Supported previewable Artifact languages eligible for in-place repair.
 * Matches the previewable code-block languages in `MarkdownRenderer` and `ArtifactPreviewPanel`.
 */
export const ARTIFACT_REPAIR_LANGUAGES = ["html", "htm", "svg"] as const;
export type ArtifactRepairLanguage = (typeof ARTIFACT_REPAIR_LANGUAGES)[number];

/**
 * Supported UI locales for localized error messages (reuses `Locale` from `@/config/i18n`).
 */
export const ARTIFACT_REPAIR_LOCALES = [
  "en",
  "ar",
] as const satisfies readonly Locale[];

export const MAX_ARTIFACT_REPAIR_MODEL_ID_CHARS = 120;

/**
 * Transport-size bounds for Artifact source code (UTF-16 code units).
 *
 * Intentionally distinct from conversational composer limits (700 / 1,000 / 4,000 chars):
 * full HTML/SVG documents routinely exceed 4,000 chars, so transport accepts up to 200,000 chars
 * (~200-400 KB) before `repair-context.ts` constructs a strictly bounded prompt context window.
 */
export const MIN_ARTIFACT_REPAIR_CODE_CHARS = 1;
export const MAX_ARTIFACT_REPAIR_CODE_CHARS = 200_000;

/**
 * Bounds for raw console error entries captured from the sandboxed preview iframe.
 * `ArtifactPreviewPanel` retains at most 50 console entries (`slice(-50)`).
 */
export const MIN_ARTIFACT_REPAIR_ERRORS = 1;
export const MAX_ARTIFACT_REPAIR_ERRORS = 50;
export const MIN_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS = 1;
export const MAX_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS = 4_000;

/**
 * Bounds for client-supplied idempotency key and attempt ownership token,
 * matching Migration 006 (`public.quota_reservations` / `reserve_daily_quota`).
 */
export const MIN_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS = 16;
export const MAX_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS = 128;
export const ARTIFACT_REPAIR_IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]+$/;

export const MIN_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS = 32;
export const MAX_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS = 128;
export const ARTIFACT_REPAIR_ATTEMPT_TOKEN_REGEX = /^[A-Za-z0-9._:-]+$/;

export const artifactRepairLanguageSchema = z.enum(ARTIFACT_REPAIR_LANGUAGES);

export const artifactRepairLocaleSchema = z.enum(ARTIFACT_REPAIR_LOCALES);

export const artifactRepairIdempotencyKeySchema = z
  .string()
  .min(MIN_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS, {
    message: `Idempotency key must be at least ${MIN_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS} characters.`,
  })
  .max(MAX_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS, {
    message: `Idempotency key cannot exceed ${MAX_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS} characters.`,
  })
  .refine((value) => value === value.trim(), {
    message: "Idempotency key must not contain leading or trailing whitespace.",
  })
  .refine((value) => ARTIFACT_REPAIR_IDEMPOTENCY_KEY_REGEX.test(value), {
    message:
      "Idempotency key may contain only ASCII letters, digits, '.', '_', ':', and '-'.",
  });

export const artifactRepairAttemptTokenSchema = z
  .string()
  .min(MIN_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS, {
    message: `Attempt token must be at least ${MIN_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS} characters.`,
  })
  .max(MAX_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS, {
    message: `Attempt token cannot exceed ${MAX_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS} characters.`,
  })
  .refine((value) => value === value.trim(), {
    message: "Attempt token must not contain leading or trailing whitespace.",
  })
  .refine((value) => ARTIFACT_REPAIR_ATTEMPT_TOKEN_REGEX.test(value), {
    message:
      "Attempt token may contain only ASCII letters, digits, '.', '_', ':', and '-'.",
  });

export const artifactRepairErrorEntrySchema = z
  .string()
  .min(MIN_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS, {
    message: "Console error entry cannot be empty.",
  })
  .max(MAX_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS, {
    message: `Console error entry cannot exceed ${MAX_ARTIFACT_REPAIR_ERROR_ENTRY_CHARS} characters.`,
  })
  .refine((entry) => entry.trim().length > 0, {
    message: "Console error entry must contain non-whitespace text.",
  })
  .refine((entry) => !entry.includes("\u0000"), {
    message: "Console error entry must not contain NUL bytes.",
  });

/**
 * Strict request payload schema for Artifact repair.
 *
 * Security invariants:
 * - `.strict()` rejects any unknown keys, including client-supplied `user_id`,
 *   `plan`, `quota`, `role`, `isAdmin`, or privilege overrides (AGENTS.md Rule 2).
 * - Preserves exact whitespace/line endings in `code` (no `.trim()` transform) so
 *   deterministic `SEARCH/REPLACE` patching operates on verbatim source text.
 * - Rejects NUL bytes (`\u0000`) and empty/whitespace-only source payloads.
 * - Never logs submitted source code or secrets, and performs no auth or quota side effects.
 */
export const artifactRepairRequestSchema = z
  .object({
    model: z
      .string()
      .trim()
      .min(1, { message: "Model identifier is required." })
      .max(MAX_ARTIFACT_REPAIR_MODEL_ID_CHARS, {
        message: `Model identifier cannot exceed ${MAX_ARTIFACT_REPAIR_MODEL_ID_CHARS} characters.`,
      })
      .refine((id): id is VerifiedModelId => isAllowedModelId(id), {
        message: "Unsupported or unverified AI model identifier.",
      }),
    language: artifactRepairLanguageSchema,
    code: z
      .string()
      .min(MIN_ARTIFACT_REPAIR_CODE_CHARS, {
        message: "Artifact source code is required.",
      })
      .max(MAX_ARTIFACT_REPAIR_CODE_CHARS, {
        message: `Artifact source code cannot exceed ${MAX_ARTIFACT_REPAIR_CODE_CHARS} characters.`,
      })
      .refine((code) => !code.includes("\u0000"), {
        message: "Artifact source code must not contain NUL bytes.",
      })
      .refine((code) => code.trim().length > 0, {
        message: "Artifact source code must contain non-whitespace content.",
      }),
    errors: z
      .array(artifactRepairErrorEntrySchema)
      .min(MIN_ARTIFACT_REPAIR_ERRORS, {
        message: "At least one console error is required for repair.",
      })
      .max(MAX_ARTIFACT_REPAIR_ERRORS, {
        message: `Cannot submit more than ${MAX_ARTIFACT_REPAIR_ERRORS} console errors per repair request.`,
      }),
    locale: artifactRepairLocaleSchema.optional().default("en"),
    idempotencyKey: artifactRepairIdempotencyKeySchema.optional(),
    attemptToken: artifactRepairAttemptTokenSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasKey = data.idempotencyKey !== undefined;
    const hasToken = data.attemptToken !== undefined;
    if (hasKey !== hasToken) {
      ctx.addIssue({
        code: "custom",
        path: [hasKey ? "attemptToken" : "idempotencyKey"],
        message: "idempotencyKey and attemptToken must be provided together.",
      });
    }
  });

export type ValidatedArtifactRepairRequest = z.infer<
  typeof artifactRepairRequestSchema
>;
