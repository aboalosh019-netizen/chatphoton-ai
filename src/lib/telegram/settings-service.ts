import "server-only";

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  TELEGRAM_INSTRUCTIONS_MAX_CHARS,
  TELEGRAM_TONES,
  type TelegramStatusDto,
} from "@/config/telegram";
import {
  isMissingConnectorSchemaError,
  type DbErrorLike,
} from "@/lib/connectors/store";
import { verifySameOriginRequest } from "@/lib/security/origin-guard";
import { checkDistributedRateLimit } from "@/lib/security/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { requireApiAuth, type ApiAuthResult } from "@/lib/supabase/auth-guard";
import type {
  Database,
  TelegramConnectionRow,
} from "@/lib/supabase/database.types";
import { loadUserEffectivePlan } from "@/lib/supabase/quotas";
import { getTelegramConfig, type TelegramConfig } from "@/lib/telegram/config";
import { createTelegramLink } from "@/lib/telegram/linking";

/**
 * Settings endpoints for `/api/connectors/telegram`. The tables are
 * service_role-only, so every query filters by the id of the verified session.
 */

export interface TelegramSettingsDependencies {
  readonly resolveAuth?: () => Promise<ApiAuthResult>;
  readonly admin?: SupabaseClient<Database> | null;
  readonly env?: NodeJS.ProcessEnv;
}

const WRITE_RATE_LIMIT = { limit: 20, windowMs: 60_000 } as const;

const updateSettingsSchema = z
  .strictObject({
    enabled: z.boolean(),
    tone: z.enum(TELEGRAM_TONES),
    instructions: z.string().trim().max(TELEGRAM_INSTRUCTIONS_MAX_CHARS),
    showNotice: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one setting is required.",
  });

const errorJson = (
  status: number,
  error: string,
  message: string,
  headers?: Record<string, string>,
) => NextResponse.json({ error, message }, { status, headers });

const unavailable = () =>
  errorJson(503, "TELEGRAM_UNAVAILABLE", "Telegram auto-reply is not available on this server yet.");
const proRequired = () =>
  errorJson(403, "PRO_REQUIRED", "Telegram auto-reply requires ChatPhoton Pro.");
const dbFailure = (error: DbErrorLike) =>
  isMissingConnectorSchemaError(error)
    ? unavailable()
    : errorJson(500, "DB_FAILED", "Telegram settings could not be saved or loaded.");

interface Session {
  readonly user: User;
  readonly admin: SupabaseClient<Database>;
  readonly config: TelegramConfig;
}

async function openSession(
  deps: TelegramSettingsDependencies | undefined,
  writeRequest?: NextRequest,
): Promise<Session | NextResponse> {
  if (writeRequest) {
    const origin = verifySameOriginRequest(writeRequest);
    if (!origin.ok) return origin.response;
  }
  const auth = await (deps?.resolveAuth ?? requireApiAuth)();
  if (!auth.ok) return auth.response;

  const config = getTelegramConfig(deps?.env);
  const admin = deps?.admin ?? createSupabaseAdminClient();
  if (!config || !admin) return unavailable();

  if (writeRequest) {
    const rate = await checkDistributedRateLimit(
      `connector:telegram:write:${auth.user.id}`,
      WRITE_RATE_LIMIT,
    );
    if (!rate.allowed) {
      return errorJson(429, "RATE_LIMITED", "Too many requests. Please wait a moment.", {
        "Retry-After": String(rate.retryAfterSeconds),
      });
    }
  }
  return { user: auth.user, admin, config };
}

const isPro = async ({ admin, user }: Session) =>
  (await loadUserEffectivePlan(admin, user.id)).plan === "pro";

function toStatus(
  config: TelegramConfig,
  pro: boolean,
  row: TelegramConnectionRow | null,
): TelegramStatusDto {
  return {
    botUsername: config.botUsername,
    isPro: pro,
    linkedName: row?.telegram_name ?? null,
    botConnected: Boolean(row?.business_connection_id),
    canReply: row?.can_reply ?? false,
    settings: {
      enabled: row?.enabled ?? false,
      tone: row?.tone ?? "friendly",
      instructions: row?.instructions ?? "",
      showNotice: row?.show_notice ?? true,
    },
  };
}

export async function getTelegramStatus(deps?: TelegramSettingsDependencies) {
  const session = await openSession(deps);
  if (session instanceof NextResponse) return session;
  const [pro, { data, error }] = await Promise.all([
    isPro(session),
    session.admin
      .from("telegram_connections")
      .select("*")
      .eq("user_id", session.user.id)
      .maybeSingle(),
  ]);
  if (error) return dbFailure(error);
  return NextResponse.json(toStatus(session.config, pro, data));
}

export async function startTelegramLink(
  request: NextRequest,
  deps?: TelegramSettingsDependencies,
) {
  const session = await openSession(deps, request);
  if (session instanceof NextResponse) return session;
  if (!(await isPro(session))) return proRequired();
  const link = await createTelegramLink({
    admin: session.admin,
    userId: session.user.id,
    botUsername: session.config.botUsername,
  });
  return link.ok ? NextResponse.json({ url: link.url }) : dbFailure(link.error);
}

export async function updateTelegramSettings(
  request: NextRequest,
  deps?: TelegramSettingsDependencies,
) {
  const session = await openSession(deps, request);
  if (session instanceof NextResponse) return session;

  const parsed = updateSettingsSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return errorJson(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid settings.",
    );
  }
  const { showNotice, ...patch } = parsed.data;

  // Switching off must keep working after Pro expires.
  const pro = await isPro(session);
  if (patch.enabled && !pro) return proRequired();

  const { data, error } = await session.admin
    .from("telegram_connections")
    .update({
      ...patch,
      ...(showNotice === undefined ? {} : { show_notice: showNotice }),
    })
    .eq("user_id", session.user.id)
    .select("*")
    .maybeSingle();
  if (error) return dbFailure(error);
  if (!data) return errorJson(409, "TELEGRAM_NOT_LINKED", "Link your Telegram account first.");
  return NextResponse.json(toStatus(session.config, pro, data));
}

/** Unlinks Telegram and deletes the stored messages with it (ON DELETE CASCADE). */
export async function disconnectTelegram(
  request: NextRequest,
  deps?: TelegramSettingsDependencies,
) {
  const session = await openSession(deps, request);
  if (session instanceof NextResponse) return session;
  for (const table of ["telegram_link_codes", "telegram_connections"] as const) {
    const { error } = await session.admin
      .from(table)
      .delete()
      .eq("user_id", session.user.id);
    if (error) return dbFailure(error);
  }
  return NextResponse.json({ ok: true });
}
