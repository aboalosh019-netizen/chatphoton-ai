/** Telegram auto-reply limits shared by the server and the settings UI. */

export const TELEGRAM_TONES = ["friendly", "professional", "brief"] as const;
export type TelegramTone = (typeof TELEGRAM_TONES)[number];

/** Matches the `instructions` CHECK in `010_telegram_autoreply.sql`. */
export const TELEGRAM_INSTRUCTIONS_MAX_CHARS = 2_000;

/** The assistant stays silent in a chat for this long after the owner types there. */
export const TELEGRAM_OWNER_PAUSE_MINUTES = 30;

/** Rolling 24-hour caps: one chat cannot drain the account, and the account cap
 *  leaves part of the owner's daily Fast quota for their own chats. */
export const TELEGRAM_MAX_REPLIES_PER_CHAT_24H = 20;
export const TELEGRAM_MAX_REPLIES_PER_ACCOUNT_24H = 70;

/** Stored Telegram messages are deleted after this many days. */
export const TELEGRAM_MESSAGE_RETENTION_DAYS = 7;

export interface TelegramAutoReplySettings {
  readonly enabled: boolean;
  readonly tone: TelegramTone;
  readonly instructions: string;
  readonly showNotice: boolean;
}

/** Response of `GET /api/connectors/telegram`. */
export interface TelegramStatusDto {
  readonly botUsername: string;
  readonly isPro: boolean;
  /** Telegram display name once linked, otherwise `null`. */
  readonly linkedName: string | null;
  /** The owner has connected the bot inside Telegram. */
  readonly botConnected: boolean;
  /** The connected bot was allowed to reply to messages. */
  readonly canReply: boolean;
  readonly settings: TelegramAutoReplySettings;
}
