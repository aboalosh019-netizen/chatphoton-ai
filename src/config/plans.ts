import type { Locale } from "@/config/i18n";
import type { AIModelConfig } from "@/config/models";

export type SubscriptionPlan = "free" | "pro";

export interface PlanDefinition {
  readonly id: SubscriptionPlan;
  readonly fastDailyLimit: number;
  readonly proDailyLimit: number;
  readonly fastCycleLimit: number;
  readonly proCycleLimit: number;
  readonly allowProModels: boolean;
  readonly maxInputChars: number;
  readonly maxContextMessages: number;
  readonly maxContextChars: number;
  readonly maxEstimatedContextTokens: number;
  readonly maxOutputTokens: number;
  readonly maxImagesPerMessage: number;
}

export interface TrialLimitsDefinition {
  readonly durationHours: number;
  readonly totalFastMessages: number;
  readonly allowProModels: boolean;
  readonly maxInputChars: number;
  readonly maxContextMessages: number;
  readonly maxContextChars: number;
  readonly maxEstimatedContextTokens: number;
  readonly maxOutputTokens: number;
  readonly maxImagesPerMessage: number;
}

export const ROLLING_CYCLE_DAYS = 30;

/**
 * One-time Pro-model trial for free accounts with a verified @gmail.com address (message-count based, not time-based):
 *  - 3 Pro-model messages total (`durationHours` is unused).
 *  - Max 700 input chars/message, 1 context message (~400 tokens), maxTokens = 300.
 */
export const TRIAL_LIMITS: TrialLimitsDefinition = {
  durationHours: 0,
  totalFastMessages: 3,
  allowProModels: true,
  maxInputChars: 700,
  maxContextMessages: 1,
  maxContextChars: 700,
  maxEstimatedContextTokens: 400,
  maxOutputTokens: 300,
  maxImagesPerMessage: 2,
};

/**
 * Authoritative Fair-Use daily & rolling 30-day cycle limits and token budgets for ChatPhoton AI:
 *  - Free tier: 10 Fast msgs/day, 200 Fast msgs/30-day cycle, 0 Pro msgs, max 1,000 input chars,
 *    4,000-token context window (16,000 chars), maxTokens = 1,024.
 *  - Pro tier: 100 Fast + 100 Pro msgs/day (strictly separate buckets, never interchangeable),
 *    rolling 30-day cycle cap of 2,000 Fast + 1,500 Pro (3,500/cycle), max 4,000 input chars,
 *    8,000-token context window (32,000 chars), maxTokens = 2,000, max 2 images/message.
 */
export const PLAN_LIMITS: Record<SubscriptionPlan, PlanDefinition> = {
  free: {
    id: "free",
    fastDailyLimit: 10,
    proDailyLimit: 0,
    fastCycleLimit: 200,
    proCycleLimit: 0,
    allowProModels: false,
    maxInputChars: 1_000,
    maxContextMessages: 10,
    maxContextChars: 16_000,
    maxEstimatedContextTokens: 4_000,
    maxOutputTokens: 1_024,
    maxImagesPerMessage: 2,
  },
  pro: {
    id: "pro",
    fastDailyLimit: 100,
    proDailyLimit: 100,
    fastCycleLimit: 2_000,
    proCycleLimit: 1_500,
    allowProModels: true,
    maxInputChars: 4_000,
    maxContextMessages: 16,
    maxContextChars: 32_000,
    maxEstimatedContextTokens: 8_000,
    maxOutputTokens: 2_000,
    maxImagesPerMessage: 2,
  },
};

export interface QuotaBucketSummary {
  readonly used: number;
  readonly limit: number;
  readonly remaining: number;
  /** Rolling 30-day messages used (from `daily_usage`). */
  readonly cycleUsed: number;
  /** Rolling 30-day cap for this bucket. */
  readonly cycleLimit: number;
  /** Active unexpired `quota_reservations` held for this bucket (in-flight). */
  readonly reserved: number;
  /** Alias of `reserved`, kept explicit for the 30-day cycle view. */
  readonly cycleReserved: number;
}

/**
 * Remaining capacity honoring BOTH the daily and rolling 30-day caps, minus active reservations.
 */
export function computeBucketRemaining(params: {
  readonly used: number;
  readonly limit: number;
  readonly reserved: number;
  readonly cycleUsed: number;
  readonly cycleLimit: number;
  readonly cycleReserved: number;
}): number {
  return Math.min(
    Math.max(0, params.limit - params.used - params.reserved),
    Math.max(
      0,
      params.cycleLimit - params.cycleUsed - params.cycleReserved,
    ),
  );
}

export interface TrialStatusSummary {
  readonly status: "eligible" | "active" | "exhausted" | "ineligible";
  readonly messagesUsed: number;
  readonly messagesLimit: number;
  readonly messagesRemaining: number;
  readonly expiresAt: string | null;
}

export interface AccountUsageSnapshot {
  readonly plan: SubscriptionPlan;
  readonly proExpiresAt: string | null;
  readonly isExpiredPro: boolean;
  readonly isAdmin: boolean;
  readonly usageDate: string;
  readonly resetAt: string;
  readonly fastModels: QuotaBucketSummary;
  readonly proModels: QuotaBucketSummary;
  readonly trial?: TrialStatusSummary | null;
}

/**
 * Paid/redeemed Pro accounts may access Pro-tier models. Free accounts may only use them
 * while an eligible Gmail trial still has messages remaining.
 */
export function hasProModelAccess(
  usage: Pick<AccountUsageSnapshot, "plan" | "trial">,
): boolean {
  if (usage.plan === "pro") return true;
  const trial = usage.trial;
  return Boolean(
    trial &&
      (trial.status === "eligible" || trial.status === "active") &&
      trial.messagesRemaining > 0,
  );
}

export interface EffectivePlanResolution {
  readonly plan: SubscriptionPlan;
  readonly proExpiresAt: string | null;
  readonly isExpiredPro: boolean;
}

export function resolveEffectivePlan(
  profile:
    | {
        readonly plan?: string | null;
        readonly pro_expires_at?: string | null;
        readonly proExpiresAt?: string | null;
      }
    | null
    | undefined,
  now: Date = new Date(),
): EffectivePlanResolution {
  const rawPlan = profile?.plan === "pro" ? "pro" : "free";
  const rawExpires =
    profile?.pro_expires_at ?? profile?.proExpiresAt ?? null;

  if (rawPlan !== "pro") {
    return {
      plan: "free",
      proExpiresAt: rawExpires,
      isExpiredPro: false,
    };
  }

  if (!rawExpires) {
    return {
      plan: "pro",
      proExpiresAt: null,
      isExpiredPro: false,
    };
  }

  const expiresMs = Date.parse(rawExpires);
  if (Number.isNaN(expiresMs) || expiresMs <= now.getTime()) {
    return {
      plan: "free",
      proExpiresAt: rawExpires,
      isExpiredPro: true,
    };
  }

  return {
    plan: "pro",
    proExpiresAt: rawExpires,
    isExpiredPro: false,
  };
}

export type ModelAccessDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly code: "PRO_REQUIRED";
      readonly requiredPlan: "pro";
      readonly currentPlan: SubscriptionPlan;
    };

export function checkModelAccessForPlan(
  plan: SubscriptionPlan,
  model: Pick<AIModelConfig, "tier">,
): ModelAccessDecision {
  if (model.tier === "pro" && !PLAN_LIMITS[plan].allowProModels) {
    return {
      allowed: false,
      code: "PRO_REQUIRED",
      requiredPlan: "pro",
      currentPlan: plan,
    };
  }
  return { allowed: true };
}

export function getDailyQuotaLimit(
  plan: SubscriptionPlan,
  isProModelBucket: boolean,
): number {
  const cfg = PLAN_LIMITS[plan];
  return isProModelBucket ? cfg.proDailyLimit : cfg.fastDailyLimit;
}

export function getRollingCycleQuotaLimit(
  plan: SubscriptionPlan,
  isProModelBucket: boolean,
): number {
  const cfg = PLAN_LIMITS[plan];
  return isProModelBucket ? cfg.proCycleLimit : cfg.fastCycleLimit;
}

export function getCurrentUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getRollingCycleStartUtcDateKey(
  now: Date = new Date(),
  days: number = ROLLING_CYCLE_DAYS,
): string {
  const start = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - Math.max(0, days - 1),
      0,
      0,
      0,
      0,
    ),
  );
  return start.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(now: Date = new Date()): string {
  const nextMidnight = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
      0,
      0,
      0,
      0,
    ),
  );
  return nextMidnight.toISOString();
}

export function buildDefaultAccountUsage(
  now: Date = new Date(),
  plan: SubscriptionPlan = "free",
): AccountUsageSnapshot {
  const limits = PLAN_LIMITS[plan];
  return {
    plan,
    proExpiresAt: null,
    isExpiredPro: false,
    isAdmin: false,
    usageDate: getCurrentUtcDateKey(now),
    resetAt: getNextUtcMidnightIso(now),
    fastModels: {
      used: 0,
      limit: limits.fastDailyLimit,
      remaining: Math.min(limits.fastDailyLimit, limits.fastCycleLimit),
      cycleUsed: 0,
      cycleLimit: limits.fastCycleLimit,
      reserved: 0,
      cycleReserved: 0,
    },
    proModels: {
      used: 0,
      limit: limits.proDailyLimit,
      remaining: Math.min(limits.proDailyLimit, limits.proCycleLimit),
      cycleUsed: 0,
      cycleLimit: limits.proCycleLimit,
      reserved: 0,
      cycleReserved: 0,
    },
  };
}

export function formatUtcResetTime(
  resetAtIso: string,
  locale: Locale = "en",
): string {
  const date = new Date(resetAtIso);
  if (Number.isNaN(date.getTime())) {
    return "00:00 UTC";
  }
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(date);
  } catch {
    return "00:00 UTC";
  }
}

export function buildProRequiredMessage(
  modelLabel: string,
  locale: Locale = "en",
): string {
  if (locale === "ar") {
    return `نموذج ${modelLabel} متاح لمشتركي باقة Pro المدفوعة فقط (غير متاح في الباقة المجانية أو فترة التجربة). رقِّ حسابك أو فعِّل كود اشتراك من صفحة الباقات للمتابعة.`;
  }
  return `${modelLabel} requires a paid ChatPhoton Pro plan (locked during Free and Trial tiers). Upgrade or redeem an activation code on /pricing to unlock all Pro models.`;
}

export function buildQuotaExceededMessage(params: {
  readonly plan: SubscriptionPlan;
  readonly isProModelBucket: boolean;
  readonly limit: number;
  readonly resetAt: string;
  readonly locale?: Locale;
  readonly capPeriod?: "daily" | "cycle_30d";
  readonly cycleLimit?: number;
}): string {
  const locale = params.locale === "ar" ? "ar" : "en";
  const resetFormatted = formatUtcResetTime(params.resetAt, locale);

  if (params.capPeriod === "cycle_30d") {
    const cycleCap =
      params.cycleLimit ??
      getRollingCycleQuotaLimit(params.plan, params.isProModelBucket);

    if (locale === "ar") {
      if (params.plan === "free") {
        return `لقد استهلكت حد دورة الـ 30 يوماً للباقة المجانية (${cycleCap} رسالة سريعة/30 يوماً). يمكنك الترقية إلى باقة Pro للحصول على 100 رسالة Fast + 100 رسالة Pro يومياً (حتى 2,000 Fast + 1,500 Pro لكل دورة 30 يوماً).`;
      }
      const bucketLabel = params.isProModelBucket
        ? "نماذج Pro"
        : "النماذج السريعة";
      return `تم الوصول إلى حد الاستخدام العادل المتجدد لآخر 30 يوماً لـ ${bucketLabel} (${cycleCap} رسالة/30 يوماً). حصتا Fast و Pro منفصلتان تماماً، ويتجدد الرصيد تدريجياً عند ${resetFormatted}.`;
    }

    if (params.plan === "free") {
      return `You have reached your Free 30-day cycle limit (${cycleCap} Fast messages/30 days). Upgrade to Pro for 100 Fast + 100 Pro messages/day (up to 2,000 Fast + 1,500 Pro per 30-day cycle).`;
    }

    const bucketName = params.isProModelBucket ? "Pro models" : "fast models";
    return `You have reached your rolling 30-day Fair-Use cap for ${bucketName} (${cycleCap} messages/30 days). Fast and Pro buckets are strictly separate; quota rolls forward daily at ${resetFormatted}.`;
  }

  if (locale === "ar") {
    if (params.plan === "free") {
      return `لقد استهلكت الحد اليومي للباقة المجانية (${params.limit} رسائل سريعة/يوم). يتجدد الرصيد عند ${resetFormatted}، أو يمكنك الترقية إلى باقة Pro للحصول على 100 رسالة Fast + 100 رسالة Pro يومياً بحصتين منفصلتين.`;
    }
    const bucketLabel = params.isProModelBucket
      ? "نماذج Pro"
      : "النماذج السريعة";
    return `تم الوصول إلى حد الاستخدام العادل اليومي لـ ${bucketLabel} (${params.limit} رسالة/يوم). حصتا Fast و Pro منفصلتان تماماً. سيتجدد رصيدك تلقائياً عند ${resetFormatted}.`;
  }

  if (params.plan === "free") {
    return `You have reached your Free daily limit (${params.limit} Fast messages/day). Your quota resets at ${resetFormatted}, or upgrade to Pro for 100 Fast + 100 Pro messages/day in separate buckets.`;
  }

  const bucketName = params.isProModelBucket ? "Pro models" : "fast models";
  return `You have reached today's Fair-Use limit for ${bucketName} (${params.limit} messages/day). Fast and Pro buckets are strictly separate. Your daily quota resets automatically at ${resetFormatted}.`;
}
