import { z } from "zod";

import { DEFAULT_MODEL_ID, isAllowedModelId } from "@/config/models";

const verifiedModelField = z
  .string()
  .refine((val) => isAllowedModelId(val), {
    message: "Unsupported or unverified AI model identifier.",
  });

const messageAttachmentSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(255),
    mimeType: z.string().min(1).max(120),
    sizeBytes: z.number().int().nonnegative().max(10 * 1024 * 1024),
    kind: z.enum(["image", "document", "code"]),
  })
  .strict();

/**
 * `.strict()` rejects any extra keys — specifically preventing clients from
 * smuggling `user_id` or `id` overrides into server endpoints (AGENTS.md Rule 2).
 */
export const createConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    model: verifiedModelField.default(DEFAULT_MODEL_ID),
    pinned: z.boolean().optional().default(false),
    initialMessage: z
      .object({
        content: z.string().max(100_000),
        attachments: z.array(messageAttachmentSchema).max(5).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const updateConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    model: verifiedModelField.optional(),
    pinned: z.boolean().optional(),
  })
  .strict()
  .refine(
    (obj) =>
      obj.title !== undefined ||
      obj.model !== undefined ||
      obj.pinned !== undefined,
    { message: "At least one field must be provided to update." },
  );

export const appendMessageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(100_000),
    attachments: z.array(messageAttachmentSchema).max(5).optional().default([]),
  })
  .strict()
  .refine(
    (msg) => msg.content.trim().length > 0 || msg.attachments.length > 0,
    { message: "Message must include text or at least one attachment." },
  );

export const updatePreferencesSchema = z
  .object({
    theme: z.enum(["dark", "light", "system"]).optional(),
    defaultModel: verifiedModelField.optional(),
    language: z.enum(["en", "ar"]).optional(),
    systemInstruction: z.string().max(8000).optional(),
    displayName: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
