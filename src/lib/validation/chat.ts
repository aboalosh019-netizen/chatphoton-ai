import { z } from "zod";

import { isAllowedModelId } from "@/config/models";
import { isAllowedToolId } from "@/config/tools";
import { optionalConnectorContextSchema } from "@/lib/connectors/validation";
import {
  MAX_CHECKPOINT_SUMMARY_CHARS,
  MAX_STUDIO_CODE_CHARS,
  MAX_STUDIO_VERSION_NUMBER,
} from "@/lib/studio/projects";
import type { AIToolId } from "@/types/chat";

export const MAX_CHAT_MESSAGE_CHARS = 32_000;
export const MAX_CHAT_HISTORY_MESSAGES = 60;
export const MAX_CHAT_TOTAL_CHARS = 240_000;
export const MAX_SYSTEM_INSTRUCTION_CHARS = 8_000;
export const MAX_IMAGES_PER_CHAT_MESSAGE = 2;

export const chatAttachmentPayloadSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(255),
    mimeType: z.string().min(1).max(120),
    sizeBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    kind: z.enum(["image", "document", "code"]),
    storagePath: z.string().min(3).max(512).optional(),
    dataBase64: z
      .string()
      .max(14_500_000)
      .regex(/^[A-Za-z0-9+/=\s]*$/, {
        message: "Attachment base64 payload is malformed.",
      })
      .optional(),
    textContent: z.string().max(200_000).optional(),
  })
  .strict();

export const chatMessageInputSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(MAX_CHAT_MESSAGE_CHARS),
    attachments: z.array(chatAttachmentPayloadSchema).max(5).optional(),
  })
  .strict()
  .refine(
    (msg) =>
      msg.content.trim().length > 0 || (msg.attachments?.length ?? 0) > 0,
    {
      message: "Each message must include non-empty text or an attachment.",
    },
  );

const aiToolIdSchema = z
  .string()
  .trim()
  .refine((id): id is AIToolId => isAllowedToolId(id), {
    message: "Unsupported AI tool identifier.",
  });

const modelIdSchema = z
  .string()
  .trim()
  .min(1, { message: "Model identifier is required." })
  .max(120)
  .refine((id) => isAllowedModelId(id), {
    message: "Unsupported or unverified AI model identifier.",
  });

/**
 * Current Studio project for a follow-up edit (`projectMode` only), sent apart
 * from chat history so trimming can never drop it. With `projectId`, the saved
 * version in the database takes precedence over `code`.
 */
export const studioProjectInputSchema = z
  .object({
    projectId: z.uuid().optional(),
    versionNumber: z.number().int().min(1).max(MAX_STUDIO_VERSION_NUMBER),
    code: z.string().min(1).max(MAX_STUDIO_CODE_CHARS),
    summary: z.string().max(MAX_CHECKPOINT_SUMMARY_CHARS).optional(),
  })
  .strict();

export type StudioProjectInput = z.infer<typeof studioProjectInputSchema>;

/**
 * Strict server-side schema for `POST /api/chat`.
 * `.strict()` rejects any unknown keys (such as smuggled `user_id` or `id`).
 */
export const chatRequestSchema = z
  .object({
    conversationId: z.uuid().optional(),
    model: modelIdSchema,
    messages: z
      .array(chatMessageInputSchema)
      .min(1, { message: "At least one message is required." })
      .max(MAX_CHAT_HISTORY_MESSAGES, {
        message: `Conversation history cannot exceed ${MAX_CHAT_HISTORY_MESSAGES} messages per request.`,
      })
      .refine((msgs) => msgs[msgs.length - 1]?.role === "user", {
        message: "The final message in a chat request must have role 'user'.",
      })
      .refine(
        (msgs) => {
          const last = msgs[msgs.length - 1];
          const imageCount = (last?.attachments ?? []).filter(
            (att) =>
              att.kind === "image" ||
              att.mimeType.trim().toLowerCase().startsWith("image/"),
          ).length;
          return imageCount <= MAX_IMAGES_PER_CHAT_MESSAGE;
        },
        {
          message: `You can attach up to ${MAX_IMAGES_PER_CHAT_MESSAGE} images per message.`,
        },
      )
      .refine(
        (msgs) =>
          msgs.reduce((sum, msg) => sum + msg.content.length, 0) <=
          MAX_CHAT_TOTAL_CHARS,
        {
          message: "Total conversation text exceeds the request size limit.",
        },
      ),
    enabledTools: z.array(aiToolIdSchema).max(10).optional(),
    systemInstruction: z
      .string()
      .max(MAX_SYSTEM_INSTRUCTION_CHARS)
      .optional(),
    locale: z.enum(["en", "ar"]).optional().default("en"),
    regenerate: z.boolean().optional().default(false),
    projectMode: z.boolean().optional().default(false),
    /** Ignored unless `projectMode` is true. */
    studioProject: studioProjectInputSchema.optional(),
    /** Optional attached repository (`{ provider: 'github', owner, repo, branch }`). */
    connectorContext: optionalConnectorContextSchema,
  })
  .strict();

/**
 * Signal to continue a cut-off Studio build. It carries no message text: the
 * server verifies the cut-off reply and writes the prompt itself.
 */
export const studioContinueRequestSchema = z
  .object({
    continueBuild: z.literal(true),
    projectMode: z.literal(true),
    conversationId: z.uuid(),
    model: modelIdSchema,
    locale: z.enum(["en", "ar"]).optional().default("en"),
    studioProject: studioProjectInputSchema.optional(),
  })
  .strict();

export type ValidatedChatRequest = z.infer<typeof chatRequestSchema>;
