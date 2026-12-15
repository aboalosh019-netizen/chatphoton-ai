import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  PLAN_LIMITS,
  ROLLING_CYCLE_DAYS,
  getCurrentUtcDateKey,
  getDailyQuotaLimit,
  getNextUtcMidnightIso,
  getRollingCycleQuotaLimit,
  computeBucketRemaining,
  getRollingCycleStartUtcDateKey,
  resolveEffectivePlan,
  type AccountUsageSnapshot,
  type EffectivePlanResolution,
  type SubscriptionPlan,
} from "@/config/plans";
import { isAdminEmail } from "@/lib/security/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type {
  ConsumeDailyQuotaRpcResult,
  Database,
} from "@/lib/supabase/database.types";
import { loadUserTrialSummary } from "@/lib/trialGuard";

/**
 * Fallback in-memory counter used ONLY if Migration 003 (`consume_daily_quota` RPC)
 * has not yet been applied in a developer's Supabase database so fair-use limits
 * remain active without crashing.
 */
const fallbackMemoryUsage = new Map<string, number>();

function sumFallbackRollingCycleCount(
  userId: string,
  bucket: "fast" | "pro",
  now: Date = new Date(),
): number {
  let total = 0;
  for (let offset = 0; offset < ROLLING_CYCLE_DAYS; offset += 1) {
    const day = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - offset,
        0,
        0,
        0,
        0,
      ),
    );
    const key = `${userId}:${getCurrentUtcDateKey(day)}:${bucket}`;
    total += fallbackMemoryUsage.get(key) ?? 0;
  }
  return total;
}

function consumeFallbackMemoryQuota(
  userId: string,
  isProModel: boolean,
  limit: number,
  cycleLimit: number,
  now: Date = new Date(),
): ConsumeDailyQuotaRpcResult {
  const usageDate = getCurrentUtcDateKey(now);
  const resetAt = getNextUtcMidnightIso(now);
  const bucket = isProModel ? "pro" : "fast";
  const bucketKey = `${userId}:${usageDate}:${bucket}`;
  const current = fallbackMemoryUsage.get(bucketKey) ?? 0;
  const cycleUsed = sumFallbackRollingCycleCount(userId, bucket, now);

  if (limit <= 0 || current >= limit) {
    return {
      allowed: false,
      used: current,
      remaining: 0,
      limit,
      usage_date: usageDate,
      reset_at: resetAt,
      cap_period: "daily",
      cycle_used: cycleUsed,
      cycle_limit: cycleLimit,
    };
  }

  if (cycleLimit <= 0 || cycleUsed >= cycleLimit) {
    return {
      allowed: false,
      used: current,
      remaining: 0,
      limit,
      usage_date: usageDate,
      reset_at: resetAt,
      cap_period: "cycle_30d",
      cycle_used: cycleUsed,
      cycle_limit: cycleLimit,
    };
  }

  const nextUsed = current + 1;
  const nextCycleUsed = cycleUsed + 1;
  fallbackMemoryUsage.set(bucketKey, nextUsed);
  return {
    allowed: true,
    used: nextUsed,
    remaining: Math.min(
      Math.max(0, limit - nextUsed),
      Math.max(0, cycleLimit - nextCycleUsed),
    ),
    limit,
    usage_date: usageDate,
    reset_at: resetAt,
    cap_period: "daily",
    cycle_used: nextCycleUsed,
    cycle_limit: cycleLimit,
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

  const cycleStartDate = getRollingCycleStartUtcDateKey(now);

  const [planInfo, cycleRes, reserved] = await Promise.all([
    loadUserEffectivePlan(params.supabase, params.userId, now),
    params.supabase
      .from("daily_usage")
      .select("usage_date, messages_used, pro_model_messages_used")
      .eq("user_id", params.userId)
      .gte("usage_date", cycleStartDate)
      .lte("usage_date", usageDate),
    loadActiveReservationCounts(params.userId, now),
  ]);

  const trial =
    planInfo.plan === "pro"
      ? null
      : await loadUserTrialSummary(params.userId, params.userEmail, now);

  const limits = PLAN_LIMITS[planInfo.plan];
  const cycleRows =
    !cycleRes.error && Array.isArray(cycleRes.data) ? cycleRes.data : null;

  let fastUsed = 0;
  let proUsed = 0;
  let fastCycleUsed = 0;
  let proCycleUsed = 0;
  if (cycleRows) {
    for (const row of cycleRows) {
      const fast = row.messages_used ?? 0;
      const pro = row.pro_model_messages_used ?? 0;
      fastCycleUsed += fast;
      proCycleUsed += pro;
      if (row.usage_date === usageDate) {
        fastUsed = fast;
        proUsed = pro;
      }
    }
  } else {
    fastUsed = readFallbackMemoryCount(params.userId, usageDate, "fast");
    proUsed = readFallbackMemoryCount(params.userId, usageDate, "pro");
    fastCycleUsed = sumFallbackRollingCycleCount(params.userId, "fast", now);
    proCycleUsed = sumFallbackRollingCycleCount(params.userId, "pro", now);
  }

  const buildBucket = (
    used: number,
    limit: number,
    cycleUsed: number,
    cycleLimit: number,
    reservedCount: number,
  ) => ({
    used,
    limit,
    remaining: computeBucketRemaining({
      used,
      limit,
      reserved: reservedCount,
      cycleUsed,
      cycleLimit,
      cycleReserved: reservedCount,
    }),
    cycleUsed,
    cycleLimit,
    reserved: reservedCount,
    cycleReserved: reservedCount,
  });

  return {
    plan: planInfo.plan,
    proExpiresAt: planInfo.proExpiresAt,
    isExpiredPro: planInfo.isExpiredPro,
    isAdmin: isAdminEmail(params.userEmail),
    usageDate,
    resetAt,
    fastModels: buildBucket(
      fastUsed,
      limits.fastDailyLimit,
      fastCycleUsed,
      limits.fastCycleLimit,
      reserved.fast,
    ),
    proModels: buildBucket(
      proUsed,
      limits.proDailyLimit,
      proCycleUsed,
      limits.proCycleLimit,
      reserved.pro,
    ),
    trial,
  };
}

/**
 * Counts active (`status = 'reserved'`, unexpired) quota reservations per bucket.
 * `quota_reservations` is service_role-only, so this uses the admin client and
 * degrades to zeros when it is unavailable or the query fails.
 */
async function loadActiveReservationCounts(
  userId: string,
  now: Date,
): Promise<{ fast: number; pro: number }> {
  const empty = { fast: 0, pro: 0 };
  try {
    const admin = createSupabaseAdminClient();
    if (!admin) return empty;
    const { data, error } = await admin
      .from("quota_reservations")
      .select("is_pro_model")
      .eq("user_id", userId)
      .eq("status", "reserved")
      .gt("expires_at", now.toISOString());
    if (error || !Array.isArray(data)) return empty;
    let pro = 0;
    for (const row of data) {
      if (row.is_pro_model) pro += 1;
    }
    return { fast: data.length - pro, pro };
  } catch {
    return empty;
  }
}

const QUOTA_RPC_RETRY_DELAYS_MS: readonly number[] = [250, 600];

function sleep(ms: number): Promise<void> {
  return ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
}

/**
 * Atomically consumes 1 message from the user's strictly separated bucket (`fast` or `pro`),
 * enforcing both the daily Fair-Use cap and the rolling 30-day cycle cap.
 *
 * When `failClosed` is `true` (used by repair-only cost-protected endpoints), any
 * database/RPC error or malformed response returns `{ allowed: false, rpc_failed: true }`
 * instead of falling back to process-local memory counters.
 */
export async function consumeUserDailyQuota(params: {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly plan: SubscriptionPlan;
  readonly isProModel: boolean;
  readonly now?: Date;
  readonly failClosed?: boolean;
  /** Backoff delays (ms) between transient RPC retries; defaults to 250ms, 600ms. */
  readonly retryDelaysMs?: readonly number[];
}): Promise<ConsumeDailyQuotaRpcResult> {
  const now = params.now ?? new Date();
  const limit = getDailyQuotaLimit(params.plan, params.isProModel);
  const cycleLimit = getRollingCycleQuotaLimit(params.plan, params.isProModel);
  const usageDate = getCurrentUtcDateKey(now);
  const resetAt = getNextUtcMidnightIso(now);
  const cycleStartDate = getRollingCycleStartUtcDateKey(now);
  const failClosed = params.failClosed === true;

  const buildFailClosedResult = (): ConsumeDailyQuotaRpcResult => ({
    allowed: false,
    used: 0,
    remaining: 0,
    limit,
    usage_date: usageDate,
    reset_at: resetAt,
    cap_period: "daily",
    cycle_limit: cycleLimit,
    rpc_failed: true,
  });

  // Best-effort pre-check of the rolling 30-day cycle cap against `daily_usage`.
  // A failed/throwing read is NOT fatal: the atomic `consume_daily_quota` RPC
  // (Migration 006) authoritatively enforces both the daily and 30-day caps.
  try {
    const { data: cycleRows, error: cycleErr } = await params.supabase
      .from("daily_usage")
      .select("usage_date, messages_used, pro_model_messages_used")
      .eq("user_id", params.userId)
      .gte("usage_date", cycleStartDate)
      .lte("usage_date", usageDate);

    if (!cycleErr && Array.isArray(cycleRows)) {
      let rollingUsed = 0;
      let todayUsed = 0;
      for (const row of cycleRows) {
        const count = params.isProModel
          ? (row.pro_model_messages_used ?? 0)
          : (row.messages_used ?? 0);
        rollingUsed += count;
        if (row.usage_date === usageDate) {
          todayUsed = count;
        }
      }

      if (cycleLimit <= 0 || rollingUsed >= cycleLimit) {
        return {
          allowed: false,
          used: todayUsed,
          remaining: 0,
          limit,
          usage_date: usageDate,
          reset_at: resetAt,
          cap_period: limit <= 0 || todayUsed >= limit ? "daily" : "cycle_30d",
          cycle_used: rollingUsed,
          cycle_limit: cycleLimit,
        };
      }
    }
  } catch {
    // Skip the pre-check; the RPC below remains authoritative.
  }

  // Transient network/RPC errors are retried briefly before failing. Only errors
  // (thrown or returned by PostgREST) are retried, never a well-formed decision.
  const retryDelays = failClosed
    ? (params.retryDelaysMs ?? QUOTA_RPC_RETRY_DELAYS_MS)
    : [];
  let data: unknown;
  let error: unknown;
  let threw = false;
  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    if (attempt > 0) {
      await sleep(retryDelays[attempt - 1] ?? 0);
    }
    threw = false;
    try {
      const rpcRes = await params.supabase.rpc("consume_daily_quota", {
        p_user_id: params.userId,
        p_is_pro_model: params.isProModel,
        p_limit: limit,
      });
      data = rpcRes.data;
      error = rpcRes.error;
    } catch {
      threw = true;
      data = undefined;
      error = undefined;
    }
    if (!threw && !error) break;
  }

  if (threw) {
    if (failClosed) {
      return buildFailClosedResult();
    }
    return consumeFallbackMemoryQuota(
      params.userId,
      params.isProModel,
      limit,
      cycleLimit,
      now,
    );
  }

  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    if (failClosed) {
      return buildFailClosedResult();
    }
    // Graceful non-crashing fallback if Migration 003 has not been run yet locally.
    return consumeFallbackMemoryQuota(
      params.userId,
      params.isProModel,
      limit,
      cycleLimit,
      now,
    );
  }

  const rec = data as Record<string, unknown>;
  if (failClosed && typeof rec.allowed !== "boolean") {
    return buildFailClosedResult();
  }
  const capPeriod =
    rec.cap_period === "cycle_30d" ? ("cycle_30d" as const) : ("daily" as const);

  return {
    allowed: rec.allowed === true,
    used: typeof rec.used === "number" ? rec.used : 0,
    remaining: typeof rec.remaining === "number" ? rec.remaining : 0,
    limit: typeof rec.limit === "number" ? rec.limit : limit,
    usage_date:
      typeof rec.usage_date === "string" ? rec.usage_date : usageDate,
    reset_at: typeof rec.reset_at === "string" ? rec.reset_at : resetAt,
    cap_period: capPeriod,
    ...(typeof rec.cycle_used === "number" ? { cycle_used: rec.cycle_used } : {}),
    cycle_limit:
      typeof rec.cycle_limit === "number" ? rec.cycle_limit : cycleLimit,
  };
}
