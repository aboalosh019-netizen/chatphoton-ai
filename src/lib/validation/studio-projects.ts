import { z } from "zod";

import { isAllowedModelId } from "@/config/models";
import {
  IDEMPOTENCY_KEY_PATTERN,
  MAX_STUDIO_CODE_CHARS,
  MAX_STUDIO_LINE_COUNT,
  MAX_STUDIO_PROMPT_SUMMARY_CHARS,
  MAX_STUDIO_SESSION_NUMBER,
  MAX_STUDIO_TITLE_CHARS,
  MAX_STUDIO_VERSION_NUMBER,
  MAX_TIMELINE_ENTRIES,
  MAX_TIMELINE_TEXT_CHARS,
  isTimelineWithinBudget,
  normalizeTimeline,
  type StudioTimelineEntry,
} from "@/lib/studio/projects";

/**
 * Studio project-history payload schemas.
 *
 * Objects use Zod's default "strip" mode on purpose: unknown keys such as a
 * client-supplied `user_id`, `userId`, `version_number` or `versionNumber` are
 * silently dropped and never reach the database (AGENTS.md Rule 2). Ownership
 * and version numbers are always derived on the server.
 */

export const studioProjectIdSchema = z.uuid();

const idempotencyKeySchema = z
  .string()
  .regex(IDEMPOTENCY_KEY_PATTERN, "Invalid idempotency key.");

const sessionNumberSchema = z.number().int().min(1).max(MAX_STUDIO_SESSION_NUMBER);
const versionNumberSchema = z.number().int().min(1).max(MAX_STUDIO_VERSION_NUMBER);

const titleSchema = z.string().trim().min(1).max(MAX_STUDIO_TITLE_CHARS);

const modelSchema = z.string().refine((val) => isAllowedModelId(val), {
  message: "Unsupported or unverified AI model identifier.",
});

// Over-long text is rejected (not silently truncated) before sanitizing; code
// blobs inside an accepted text are stripped by `normalizeTimeline`.
const timelineTextSchema = z.string().max(MAX_TIMELINE_TEXT_CHARS * 4);

const timelineEntrySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), text: timelineTextSchema }),
  z.object({
    type: z.literal("assistant"),
    text: timelineTextSchema,
    versionNumber: versionNumberSchema.optional(),
  }),
  z.object({
    type: z.literal("handoff"),
    sessionNumber: sessionNumberSchema,
    versionNumber: versionNumberSchema,
  }),
  z.object({
    type: z.literal("checkpoint"),
    versionNumber: versionNumberSchema,
    summary: timelineTextSchema.default(""),
  }),
]);

export const studioTimelineSchema = z
  .array(timelineEntrySchema)
  .max(MAX_TIMELINE_ENTRIES)
  .transform((entries): StudioTimelineEntry[] => normalizeTimeline(entries))
  .refine((entries) => isTimelineWithinBudget(entries), {
    message: "Timeline is too large.",
  });

const versionPayloadSchema = z.object({
  promptSummary: z.string().trim().max(MAX_STUDIO_PROMPT_SUMMARY_CHARS),
  code: z.string().min(1).max(MAX_STUDIO_CODE_CHARS),
  lineCount: z.number().int().min(1).max(MAX_STUDIO_LINE_COUNT),
  sessionNumber: sessionNumberSchema.default(1),
  timeline: studioTimelineSchema.default([]),
});

export const createStudioProjectSchema = z.object({
  title: titleSchema,
  model: modelSchema,
  idempotencyKey: idempotencyKeySchema,
  activeConversationId: z.uuid().nullable().optional(),
  sessionNumber: sessionNumberSchema.default(1),
  timeline: studioTimelineSchema.default([]),
  version: versionPayloadSchema.optional(),
});

export const appendStudioVersionSchema = versionPayloadSchema.extend({
  idempotencyKey: idempotencyKeySchema,
  activeConversationId: z.uuid().nullable().optional(),
});

export const updateStudioProjectSchema = z
  .object({
    title: titleSchema.optional(),
    model: modelSchema.optional(),
    sessionNumber: sessionNumberSchema.optional(),
    activeConversationId: z.uuid().nullable().optional(),
    timeline: studioTimelineSchema.optional(),
  })
  .refine((v) => Object.values(v).some((field) => field !== undefined), {
    message: "No updatable fields provided.",
  });

export type CreateStudioProjectInput = z.infer<typeof createStudioProjectSchema>;
export type AppendStudioVersionInput = z.infer<typeof appendStudioVersionSchema>;
export type UpdateStudioProjectInput = z.infer<typeof updateStudioProjectSchema>;
