import "server-only";

import { z } from "zod";

/**
 * The subset of Bot API updates used by auto-reply. Keep `allowed_updates` in
 * `scripts/telegram-webhook.mjs` in sync with these top-level fields.
 */

const telegramId = z.number().int();

const userSchema = z.object({
  id: telegramId.positive(),
  is_bot: z.boolean(),
  first_name: z.string(),
  last_name: z.string().optional(),
  username: z.string().optional(),
  language_code: z.string().optional(),
});

// Loose: attachments are detected by field presence (see `describeMessage`).
const messageSchema = z.looseObject({
  message_id: telegramId,
  from: userSchema.optional(),
  chat: z.object({ id: telegramId, type: z.string() }),
  text: z.string().optional(),
  caption: z.string().optional(),
  business_connection_id: z.string().optional(),
  sender_business_bot: z.unknown().optional(),
  is_from_offline: z.boolean().optional(),
});

export const businessConnectionSchema = z.object({
  id: z.string().min(1).max(255),
  user: userSchema,
  is_enabled: z.boolean(),
  rights: z.object({ can_reply: z.boolean().optional() }).optional(),
});

export const telegramUpdateSchema = z.object({
  update_id: telegramId,
  message: messageSchema.optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: userSchema,
      data: z.string().optional(),
    })
    .optional(),
  business_connection: businessConnectionSchema.optional(),
  business_message: messageSchema.optional(),
});

export type TelegramUser = z.infer<typeof userSchema>;
export type TelegramMessage = z.infer<typeof messageSchema>;
export type TelegramBusinessConnection = z.infer<typeof businessConnectionSchema>;

/** Attachment fields and the label the model sees instead of the file. */
const ATTACHMENT_LABELS: readonly (readonly [field: string, label: string])[] = [
  ["photo", "photo"],
  ["voice", "voice message"],
  ["video", "video"],
  ["video_note", "video message"],
  ["audio", "audio"],
  // Animations also carry `document`, so they must be checked first.
  ["animation", "GIF"],
  ["document", "file"],
  ["sticker", "sticker"],
  ["location", "location"],
  ["contact", "contact card"],
  ["poll", "poll"],
];

const MAX_STORED_CHARS = 4_000;

/** Text form of a message, or `null` for service messages without content. */
export function describeMessage(message: TelegramMessage): string | null {
  const attachment = ATTACHMENT_LABELS.find(([field]) => message[field] != null);
  const parts = [
    attachment ? `[${attachment[1]}]` : "",
    message.text ?? message.caption ?? "",
  ];
  const content = parts
    .filter(Boolean)
    .join(" ")
    .replaceAll("\u0000", "")
    .slice(0, MAX_STORED_CHARS)
    // Never leave half of a surrogate pair at the cut: PostgreSQL rejects it.
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();
  return content || null;
}

export function telegramDisplayName(user: TelegramUser): string {
  const name = [user.first_name, user.last_name]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);
  return name || user.username || String(user.id);
}
