import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { dictionaries } from "@/config/i18n";
import {
  TELEGRAM_MAX_REPLIES_PER_ACCOUNT_24H,
  TELEGRAM_MAX_REPLIES_PER_CHAT_24H,
  TELEGRAM_MESSAGE_RETENTION_DAYS,
  TELEGRAM_OWNER_PAUSE_MINUTES,
} from "@/config/telegram";
import type { AIMessage } from "@/lib/ai/types";
import { moderateChatInput } from "@/lib/security/moderation";
import type {
  Database,
  TelegramConnectionRow,
} from "@/lib/supabase/database.types";
import type { TelegramApi } from "@/lib/telegram/api";
import { generateTelegramReply } from "@/lib/telegram/generate-reply";

/** People often split one thought over several messages; wait for the last one. */
const DEBOUNCE_MS = 4_000;
const CONTEXT_MESSAGES = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface AutoReplyContext {
  readonly admin: SupabaseClient<Database>;
  readonly api: TelegramApi;
  readonly generate?: typeof generateTelegramReply;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

export interface AutoReplyTrigger {
  readonly connection: TelegramConnectionRow;
  readonly chatId: number;
  readonly messageId: number;
  readonly content: string;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Best effort: keeps the 7-day retention promise whenever messages arrive. */
export async function purgeExpiredTelegramMessages(
  admin: SupabaseClient<Database>,
  now: number,
): Promise<void> {
  await admin
    .from("telegram_messages")
    .delete()
    .lt(
      "created_at",
      new Date(now - TELEGRAM_MESSAGE_RETENTION_DAYS * DAY_MS).toISOString(),
    );
}

async function isOwnerActive(
  admin: SupabaseClient<Database>,
  userId: string,
  chatId: number,
  now: number,
): Promise<boolean> {
  const { data, error } = await admin
    .from("telegram_messages")
    .select("message_id")
    .eq("user_id", userId)
    .eq("chat_id", chatId)
    .eq("sender", "owner")
    .gte(
      "created_at",
      new Date(now - TELEGRAM_OWNER_PAUSE_MINUTES * 60_000).toISOString(),
    )
    .limit(1);
  // On a failed read, assume the owner is there: silence is the safe default.
  return Boolean(error) || (data?.length ?? 0) > 0;
}

async function isWithinReplyCaps(
  admin: SupabaseClient<Database>,
  userId: string,
  chatId: number,
  now: number,
): Promise<boolean> {
  const { data, error } = await admin
    .from("telegram_messages")
    .select("chat_id")
    .eq("user_id", userId)
    .eq("sender", "assistant")
    .gte("created_at", new Date(now - DAY_MS).toISOString())
    .limit(TELEGRAM_MAX_REPLIES_PER_ACCOUNT_24H);
  if (error || !data) return false;
  return (
    data.length < TELEGRAM_MAX_REPLIES_PER_ACCOUNT_24H &&
    data.filter((row) => row.chat_id === chatId).length <
      TELEGRAM_MAX_REPLIES_PER_CHAT_24H
  );
}

/** Newest-first rows -> oldest-first turns, merging consecutive same-side messages. */
export function buildReplyHistory(
  rowsNewestFirst: readonly { readonly sender: string; readonly content: string }[],
): AIMessage[] {
  const history: { role: AIMessage["role"]; content: string }[] = [];
  for (const row of [...rowsNewestFirst].reverse()) {
    const role = row.sender === "contact" ? "user" : "assistant";
    const last = history.at(-1);
    if (last?.role === role) last.content += `\n${row.content}`;
    else history.push({ role, content: row.content });
  }
  return history;
}

function withNotice(reply: string, showNotice: boolean): string {
  if (!showNotice) return reply;
  const locale = /[\u0600-\u06FF]/.test(reply) ? "ar" : "en";
  return `${reply}\n\n${dictionaries[locale].telegram.bot.notice}`;
}

/** Decides whether to answer one stored contact message, and answers it. */
export async function replyToContact(
  trigger: AutoReplyTrigger,
  context: AutoReplyContext,
): Promise<void> {
  const { admin, api } = context;
  const { connection, chatId, messageId } = trigger;
  const userId = connection.user_id;
  const now = context.now ?? Date.now;

  await (context.sleep ?? defaultSleep)(DEBOUNCE_MS);

  const { data: recent, error } = await admin
    .from("telegram_messages")
    .select("message_id, sender, content")
    .eq("user_id", userId)
    .eq("chat_id", chatId)
    .gte(
      "created_at",
      new Date(now() - TELEGRAM_MESSAGE_RETENTION_DAYS * DAY_MS).toISOString(),
    )
    .order("message_id", { ascending: false })
    .limit(CONTEXT_MESSAGES);
  // If something newer arrived, its own handler decides about the reply.
  if (error || recent?.[0]?.message_id !== messageId) return;

  if (await isOwnerActive(admin, userId, chatId, now())) return;
  if (!(await isWithinReplyCaps(admin, userId, chatId, now()))) return;
  // Sensitive messages are left for the owner instead of an automatic refusal.
  if (!moderateChatInput(trigger.content).allowed) return;

  const reply = await (context.generate ?? generateTelegramReply)({
    admin,
    userId,
    ownerName: connection.telegram_name,
    tone: connection.tone,
    instructions: connection.instructions,
    history: buildReplyHistory(recent),
    idempotencyKey: `telegram:reply:${chatId}:${messageId}`,
  });
  if (!reply) return;

  // The owner may have answered, switched auto-reply off or removed the bot
  // while the reply was being generated.
  const [{ data: current }, ownerActive] = await Promise.all([
    admin
      .from("telegram_connections")
      .select("enabled, can_reply, business_connection_id")
      .eq("user_id", userId)
      .maybeSingle(),
    isOwnerActive(admin, userId, chatId, now()),
  ]);
  if (
    ownerActive ||
    !current?.enabled ||
    !current.can_reply ||
    current.business_connection_id !== connection.business_connection_id
  ) {
    return;
  }

  const sent = await api.call("sendMessage", {
    business_connection_id: connection.business_connection_id,
    chat_id: chatId,
    text: withNotice(reply, connection.show_notice),
  });
  if (!sent.ok) {
    console.error("[telegram] sendMessage failed:", sent.description);
    return;
  }

  const sentId = (sent.result as { message_id?: unknown } | null)?.message_id;
  if (typeof sentId !== "number") return;
  const stored = await admin.from("telegram_messages").insert({
    user_id: userId,
    chat_id: chatId,
    message_id: sentId,
    sender: "assistant",
    content: reply,
  });
  if (stored.error) {
    console.error("[telegram] storing reply failed:", stored.error.code);
  }
}
