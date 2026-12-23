import "server-only";

import { createHash, randomBytes } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { dictionaries, type Locale } from "@/config/i18n";
import type { Database } from "@/lib/supabase/database.types";
import type { TelegramApi } from "@/lib/telegram/api";
import {
  telegramDisplayName,
  type TelegramMessage,
  type TelegramUser,
} from "@/lib/telegram/updates";

/**
 * Linking flow:
 *   1. Settings creates a single-use code and a `t.me/<bot>?start=<code>` URL.
 *   2. Opening it makes the bot show WHICH ChatPhoton account is asking.
 *   3. Only the "Confirm" button links the accounts.
 *
 * Step 2 matters: without it, anyone could send their own link to a victim and
 * gain control over automatic replies sent from the victim's account.
 */

type AdminClient = SupabaseClient<Database>;

export const TELEGRAM_LINK_TTL_MS = 10 * 60 * 1000;
const LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const START_COMMAND_PATTERN = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/;
const CONFIRM_PREFIX = "link:";
const UNIQUE_VIOLATION = "23505";

const hashLinkCode = (code: string) =>
  createHash("sha256").update(code).digest("hex");

const localeOf = (user: TelegramUser): Locale =>
  user.language_code?.toLowerCase().startsWith("ar") ? "ar" : "en";

/** Creates (or replaces) the user's link code and returns its Telegram URL. */
export async function createTelegramLink(params: {
  readonly admin: AdminClient;
  readonly userId: string;
  readonly botUsername: string;
  readonly now?: number;
}) {
  const code = randomBytes(24).toString("base64url");
  const { error } = await params.admin.from("telegram_link_codes").upsert(
    {
      user_id: params.userId,
      code_hash: hashLinkCode(code),
      expires_at: new Date(
        (params.now ?? Date.now()) + TELEGRAM_LINK_TTL_MS,
      ).toISOString(),
    },
    { onConflict: "user_id" },
  );
  return error
    ? { ok: false as const, error }
    : {
        ok: true as const,
        url: `https://t.me/${params.botUsername}?start=${code}`,
      };
}

function maskEmail(email: string | undefined): string {
  const [local, domain] = (email ?? "").split("@");
  return local && domain ? `${local.slice(0, 2)}***@${domain}` : "***";
}

interface LinkingContext {
  readonly admin: AdminClient;
  readonly api: TelegramApi;
  readonly now?: number;
}

/** Handles `/start` in the private chat with the bot. */
export async function handleStartCommand(
  message: TelegramMessage,
  { admin, api, now = Date.now() }: LinkingContext,
): Promise<void> {
  const { from, chat } = message;
  if (!from || from.is_bot || chat.type !== "private") return;
  const match = START_COMMAND_PATTERN.exec(message.text ?? "");
  if (!match) return;

  const bot = dictionaries[localeOf(from)].telegram.bot;
  const code = match[1];
  if (!code) {
    await api.call("sendMessage", { chat_id: chat.id, text: bot.startHint });
    return;
  }

  let ownerEmail: string | undefined;
  let valid = false;
  if (LINK_CODE_PATTERN.test(code)) {
    const { data, error } = await admin
      .from("telegram_link_codes")
      .select("user_id")
      .eq("code_hash", hashLinkCode(code))
      .gte("expires_at", new Date(now).toISOString())
      .maybeSingle();
    if (error) throw new Error("telegram_link_codes read failed");
    if (data) {
      valid = true;
      const account = await admin.auth.admin.getUserById(data.user_id);
      ownerEmail = account.data.user?.email;
    }
  }

  await api.call(
    "sendMessage",
    valid
      ? {
          chat_id: chat.id,
          text: bot.confirmPrompt.replace("{account}", maskEmail(ownerEmail)),
          reply_markup: {
            inline_keyboard: [
              [{ text: bot.confirmButton, callback_data: `${CONFIRM_PREFIX}${code}` }],
            ],
          },
        }
      : { chat_id: chat.id, text: bot.linkExpired },
  );
}

type LinkOutcome = "linked" | "expired" | "taken";

async function consumeLinkCode(
  code: string,
  from: TelegramUser,
  { admin, now = Date.now() }: LinkingContext,
): Promise<LinkOutcome> {
  if (!LINK_CODE_PATTERN.test(code)) return "expired";

  // DELETE … RETURNING makes the code single-use even for parallel clicks.
  const { data: claimed, error: claimError } = await admin
    .from("telegram_link_codes")
    .delete()
    .eq("code_hash", hashLinkCode(code))
    .gte("expires_at", new Date(now).toISOString())
    .select("user_id")
    .maybeSingle();
  if (claimError) throw new Error("telegram_link_codes claim failed");
  if (!claimed) return "expired";

  const { data: current, error: readError } = await admin
    .from("telegram_connections")
    .select("user_id")
    .eq("telegram_user_id", from.id)
    .maybeSingle();
  if (readError) throw new Error("telegram_connections read failed");
  if (current) return current.user_id === claimed.user_id ? "linked" : "taken";

  // Switching to another Telegram account starts clean: settings and stored
  // messages of the previous one are removed with its row.
  const removed = await admin
    .from("telegram_connections")
    .delete()
    .eq("user_id", claimed.user_id);
  if (removed.error) throw new Error("telegram_connections delete failed");

  const { error: insertError } = await admin.from("telegram_connections").insert({
    user_id: claimed.user_id,
    telegram_user_id: from.id,
    telegram_name: telegramDisplayName(from),
  });
  if (insertError?.code === UNIQUE_VIOLATION) return "taken";
  if (insertError) throw new Error("telegram_connections insert failed");
  return "linked";
}

/** Handles the "Confirm" button of the linking prompt. */
export async function handleLinkConfirmation(
  query: { readonly id: string; readonly from: TelegramUser; readonly data?: string },
  context: LinkingContext,
): Promise<void> {
  if (!query.data?.startsWith(CONFIRM_PREFIX)) return;
  const bot = dictionaries[localeOf(query.from)].telegram.bot;
  const outcome = await consumeLinkCode(
    query.data.slice(CONFIRM_PREFIX.length),
    query.from,
    context,
  );
  const text = {
    linked: bot.linked,
    expired: bot.linkExpired,
    taken: bot.alreadyLinked,
  }[outcome];
  // The prompt lives in the private chat, whose id equals the user's id.
  await Promise.all([
    context.api.call("answerCallbackQuery", { callback_query_id: query.id }),
    context.api.call("sendMessage", { chat_id: query.from.id, text }),
  ]);
}
