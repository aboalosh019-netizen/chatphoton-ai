import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  PLAN_LIMITS,
  getCurrentUtcDateKey,
  getDailyQuotaLimit,
  getNextUtcMidnightIso,
  resolveEffectivePlan,
  type AccountUsageSnapshot,
  type EffectivePlanResolution,
  type SubscriptionPlan,
} from "@/config/plans";
import { isAdminEmail } from "@/lib/security/env";
import { loadUserTrialSummary } from "@/lib/trialGuard";
import type {
  ConsumeDailyQuotaRpcResult,
  Database,
} from "@/lib/supabase/database.types";

/**
 * Fallback in-memory counter used ONLY if Migration 003 (`consume_daily_quota` RPC)
 * has not yet been applied in a developer's Supabase database so fair-use limits
 * remain active without crashing.
 */
const fallbackMemoryUsage = new Map<string, number>();

function consumeFallbackMemoryQuota(
  userId: string,
  isProModel: boolean,
  limit: number,
  now: Date = new Date(),
): ConsumeDailyQuotaRpcResult {
  const usageDate = getCurrentUtcDateKey(now);
  const resetAt = getNextUtcMidnightIso(now);
  const bucketKey = `${userId}:${usageDate}:${isProModel ? "pro" : "fast"}`;
  const current = fallbackMemoryUsage.get(bucketKey) ?? 0;

  if (limit <= 0 || current >= limit) {
    return {
      allowed: false,
      used: current,
      remaining: 0,
      limit,
      usage_date: usageDate,
      reset_at: resetAt,
    };
  }

  const nextUsed = current + 1;
  fallbackMemoryUsage.set(bucketKey, nextUsed);
  return {
    allowed: true,
    used: nextUsed,
    remaining: Math.max(0, limit - nextUsed),
    limit,
    usage_date: usageDate,
    reset_at: resetAt,
  };
}

function readFallbackMemoryCount(
  userId: string,
  usageDate: string,
  bucket: "fast" | "pro",
): number {
  return fallbackMemoryUsage.get(`${userId}:${usageDate}:${bucket}`) ?? 0;
}

/**
 * Reads a user's `plan` and `pro_expires_at` from `public.profiles`, gracefully
 * defaulting to `free` if Migration 003 columns are not yet applied.
 */
export async function loadUserEffectivePlan(
  supabase: SupabaseClient<Database>,
  userId: string,
  now: Date = new Date(),
): Promise<EffectivePlanResolution> {
  const { data, error } = await supabase
    .from("profiles")
    .select("plan, pro_expires_at")
    .eq("id", userId)
    .maybeSingle();

  if (error || !data) {
    return {
      plan: "free",
      proExpiresAt: null,
      isExpiredPro: false,
    };
  }

  return resolveEffectivePlan(data, now);
}

/**
 * Loads the complete `AccountUsageSnapshot` for `/api/account/usage` and SSR bootstrap.
 */
export async function loadAccountUsageSnapshot(params: {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly userEmail: string | null | undefined;
  readonly now?: Date;
}): Promise<AccountUsageSnapshot> {
  const now = params.now ?? new Date();
  const usageDate = getCurrentUtcDateKey(now);
  const resetAt = getNextUtcMidnightIso(now);

  const [planInfo, dailyRes] = await Promise.all([
    loadUserEffectivePlan(params.supabase, params.userId, now),
    params.supabase
      .from("daily_usage")
      .select("messages_used, pro_model_messages_used")
      .eq("user_id", params.userId)
      .eq("usage_date", usageDate)
      .maybeSingle(),
  ]);

  const trial =
    planInfo.plan === "pro"
      ? null
      : await loadUserTrialSummary(params.userId, params.userEmail, now);

  const limits = PLAN_LIMITS[planInfo.plan];
  const fastUsed = dailyRes.error
    ? readFallbackMemoryCount(params.userId, usageDate, "fast")
    : (dailyRes.data?.messages_used ?? 0);
  const proUsed = dailyRes.error
    ? readFallbackMemoryCount(params.userId, usageDate, "pro")
    : (dailyRes.data?.pro_model_messages_used ?? 0);

  return {
    plan: planInfo.plan,
    proExpiresAt: planInfo.proExpiresAt,
    isExpiredPro: planInfo.isExpiredPro,
    isAdmin: isAdminEmail(params.userEmail),
    usageDate,
    resetAt,
    fastModels: {
      used: fastUsed,
      limit: limits.fastDailyLimit,
      remaining: Math.max(0, limits.fastDailyLimit - fastUsed),
    },
    proModels: {
      used: proUsed,
      limit: limits.proDailyLimit,
      remaining: Math.max(0, limits.proDailyLimit - proUsed),
    },
    trial,
  };
}

/**
 * Atomically consumes 1 message from the user's daily bucket (`fast` or `pro`) via
 * PostgreSQL `consume_daily_quota` RPC.
 */
export async function consumeUserDailyQuota(params: {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly plan: SubscriptionPlan;
  readonly isProModel: boolean;
  readonly now?: Date;
}): Promise<ConsumeDailyQuotaRpcResult> {
  const now = params.now ?? new Date();
  const limit = getDailyQuotaLimit(params.plan, params.isProModel);

  const { data, error } = await params.supabase.rpc("consume_daily_quota", {
    p_user_id: params.userId,
    p_is_pro_model: params.isProModel,
    p_limit: limit,
  });

  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    // Graceful non-crashing fallback if Migration 003 has not been run yet locally.
    return consumeFallbackMemoryQuota(
      params.userId,
      params.isProModel,
      limit,
      now,
    );
  }

  const rec = data as Record<string, unknown>;
  return {
    allowed: rec.allowed === true,
    used: typeof rec.used === "number" ? rec.used : 0,
    remaining: typeof rec.remaining === "number" ? rec.remaining : 0,
    limit: typeof rec.limit === "number" ? rec.limit : limit,
    usage_date:
      typeof rec.usage_date === "string"
        ? rec.usage_date
        : getCurrentUtcDateKey(now),
    reset_at:
      typeof rec.reset_at === "string"
        ? rec.reset_at
        : getNextUtcMidnightIso(now),
  };
}
