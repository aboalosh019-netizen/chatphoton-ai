import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";

import { checkDistributedRateLimit } from "@/lib/security/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type {
  Database,
  TelegramConnectionRow,
} from "@/lib/supabase/database.types";
import { loadUserEffectivePlan } from "@/lib/supabase/quotas";
import { createTelegramApi, type TelegramApi } from "@/lib/telegram/api";
import {
  purgeExpiredTelegramMessages,
  replyToContact,
  type AutoReplyContext,
} from "@/lib/telegram/auto-reply";
import { getTelegramConfig } from "@/lib/telegram/config";
import {
  handleLinkConfirmation,
  handleStartCommand,
} from "@/lib/telegram/linking";
import {
  businessConnectionSchema,
  describeMessage,
  telegramUpdateSchema,
  type TelegramBusinessConnection,
  type TelegramMessage,
} from "@/lib/telegram/updates";

/**
 * `POST /api/connectors/telegram/webhook`
 *
 * Status codes drive Telegram's delivery: any 2xx acknowledges the update, and
 * anything else makes Telegram send it again. Storage failures therefore answer
 * 500, while updates we do not use answer 200.
 */

type AdminClient = SupabaseClient<Database>;

export interface TelegramWebhookDependencies
  extends Pick<AutoReplyContext, "generate" | "sleep" | "now"> {
  readonly env?: NodeJS.ProcessEnv;
  readonly admin?: AdminClient | null;
  readonly api?: TelegramApi;
  readonly schedule?: (task: () => Promise<void>) => void;
}

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const RESOLVE_RATE_LIMIT = { limit: 3, windowMs: 10 * 60_000 } as const;

function secretMatches(received: string | null, expected: string): boolean {
  // Hashing first gives equal lengths, as timingSafeEqual requires.
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return received !== null && timingSafeEqual(digest(received), digest(expected));
}

/** Mirrors the bot's connection state in Telegram onto the linked account. */
async function syncBusinessConnection(
  admin: AdminClient,
  incoming: TelegramBusinessConnection,
): Promise<TelegramConnectionRow | null> {
  let update = admin
    .from("telegram_connections")
    .update(
      incoming.is_enabled
        ? {
            business_connection_id: incoming.id,
            can_reply: incoming.rights?.can_reply === true,
          }
        : { business_connection_id: null, can_reply: false },
    )
    .eq("telegram_user_id", incoming.user.id);
  // A late "disabled" for an old connection must not drop the current one.
  if (!incoming.is_enabled) {
    update = update.eq("business_connection_id", incoming.id);
  }
  const { data, error } = await update.select("*").maybeSingle();
  if (error) throw new Error("telegram_connections sync failed");
  return data;
}

/**
 * Finds the linked account for a business message. If the bot was connected in
 * Telegram before the accounts were linked, the connection id is still unknown
 * here, so it is looked up once (rate-limited) and stored.
 */
async function findConnection(
  admin: AdminClient,
  api: TelegramApi,
  businessConnectionId: string,
): Promise<TelegramConnectionRow | null> {
  const { data, error } = await admin
    .from("telegram_connections")
    .select("*")
    .eq("business_connection_id", businessConnectionId)
    .maybeSingle();
  if (error) throw new Error("telegram_connections read failed");
  if (data) return data;

  const allowed = await checkDistributedRateLimit(
    `telegram:resolve:${businessConnectionId}`,
    RESOLVE_RATE_LIMIT,
  );
  if (!allowed.allowed) return null;
  const lookup = await api.call("getBusinessConnection", {
    business_connection_id: businessConnectionId,
  });
  const parsed = businessConnectionSchema.safeParse(
    lookup.ok ? lookup.result : null,
  );
  return parsed.success && parsed.data.is_enabled
    ? syncBusinessConnection(admin, parsed.data)
    : null;
}

async function handleBusinessMessage(
  message: TelegramMessage,
  admin: AdminClient,
  api: TelegramApi,
  deps: TelegramWebhookDependencies | undefined,
): Promise<void> {
  const { from, chat, business_connection_id: connectionId } = message;
  if (
    !connectionId ||
    !from ||
    from.is_bot ||
    chat.type !== "private" ||
    // Sent by a connected bot (us), or by Telegram's own away/greeting/scheduled
    // messages: neither means that a person is typing.
    message.sender_business_bot ||
    message.is_from_offline
  ) {
    return;
  }
  const content = describeMessage(message);
  if (!content) return;

  const connection = await findConnection(admin, api, connectionId);
  // Nothing is stored unless auto-reply is on and could actually answer.
  if (!connection?.enabled || !connection.can_reply) return;
  if (chat.id === connection.telegram_user_id) return; // Saved Messages
  const { plan } = await loadUserEffectivePlan(admin, connection.user_id);
  if (plan !== "pro") return;

  const isOwner = from.id === connection.telegram_user_id;
  const { error } = await admin.from("telegram_messages").insert({
    user_id: connection.user_id,
    chat_id: chat.id,
    message_id: message.message_id,
    sender: isOwner ? "owner" : "contact",
    content,
  });
  // Redelivered update, or the account was disconnected a moment ago.
  if (error?.code === UNIQUE_VIOLATION || error?.code === FOREIGN_KEY_VIOLATION) {
    return;
  }
  if (error) throw new Error("telegram_messages insert failed");

  const now = deps?.now ?? Date.now;
  (deps?.schedule ?? after)(async () => {
    try {
      await purgeExpiredTelegramMessages(admin, now());
      if (isOwner) return;
      await replyToContact(
        { connection, chatId: chat.id, messageId: message.message_id, content },
        { admin, api, generate: deps?.generate, sleep: deps?.sleep, now },
      );
    } catch {
      console.error("[telegram] auto-reply failed");
    }
  });
}

export async function handleTelegramWebhook(
  request: Request,
  deps?: TelegramWebhookDependencies,
): Promise<NextResponse> {
  const config = getTelegramConfig(deps?.env);
  if (!config) {
    return NextResponse.json({ error: "TELEGRAM_NOT_CONFIGURED" }, { status: 503 });
  }
  const received = request.headers.get("x-telegram-bot-api-secret-token");
  if (!secretMatches(received, config.webhookSecret)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const admin = deps?.admin ?? createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_ADMIN_NOT_CONFIGURED" }, { status: 503 });
  }

  const acknowledged = NextResponse.json({ ok: true });
  const parsed = telegramUpdateSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return acknowledged;

  const api = deps?.api ?? createTelegramApi(config.botToken);
  const update = parsed.data;
  try {
    if (update.business_message) {
      await handleBusinessMessage(update.business_message, admin, api, deps);
    } else if (update.business_connection) {
      await syncBusinessConnection(admin, update.business_connection);
    } else if (update.callback_query) {
      await handleLinkConfirmation(update.callback_query, {
        admin,
        api,
        now: deps?.now?.(),
      });
    } else if (update.message) {
      await handleStartCommand(update.message, { admin, api, now: deps?.now?.() });
    }
  } catch (error) {
    // Messages thrown in this module are fixed strings without user data.
    console.error("[telegram] update failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "TEMPORARY_FAILURE" }, { status: 500 });
  }
  return acknowledged;
}
