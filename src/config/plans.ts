import type { Locale } from "@/config/i18n";
import type { AIModelConfig } from "@/config/models";

export type SubscriptionPlan = "free" | "pro";

export interface PlanDefinition {
  readonly id: SubscriptionPlan;
  readonly fastDailyLimit: number;
  readonly proDailyLimit: number;
  readonly allowProModels: boolean;
  readonly maxContextMessages: number;
  readonly maxContextChars: number;
  readonly maxEstimatedContextTokens: number;
}

/**
 * Authoritative Fair-Use daily limits and context window budgets for ChatPhoton AI.
 *  - Free tier: 10 fast-model messages/day, Pro-only models locked, 10-message context window.
 *  - Pro tier: 200 fast-model messages/day + 200 Pro-model messages/day, all models unlocked, 12-message sliding window.
 */
export const PLAN_LIMITS: Record<SubscriptionPlan, PlanDefinition> = {
  free: {
    id: "free",
    fastDailyLimit: 10,
    proDailyLimit: 0,
    allowProModels: false,
    maxContextMessages: 10,
    maxContextChars: 24_000,
    maxEstimatedContextTokens: 6_000,
  },
  pro: {
    id: "pro",
    fastDailyLimit: 120,
    proDailyLimit: 40,
    allowProModels: true,
    maxContextMessages: 12,
    maxContextChars: 48_000,
    maxEstimatedContextTokens: 12_000,
  },
};

export interface QuotaBucketSummary {
  readonly used: number;
  readonly limit: number;
  readonly remaining: number;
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

export function hasProModelAccess(
  usage: Pick<AccountUsageSnapshot, "plan" | "trial">,
  nowMs: number = Date.now(),
): boolean {
  if (usage.plan === "pro") return true;
  const trial = usage.trial;
  if (!trial) return false;
  if (trial.status === "eligible") return true;
  if (trial.status === "active") {
    const notExpired = !trial.expiresAt || Date.parse(trial.expiresAt) > nowMs;
    return notExpired && trial.messagesRemaining > 0;
  }
  return false;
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

export function getCurrentUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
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
      remaining: limits.fastDailyLimit,
    },
    proModels: {
      used: 0,
      limit: limits.proDailyLimit,
      remaining: limits.proDailyLimit,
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
    return `نموذج ${modelLabel} متاح لمشتركي باقة Pro فقط. رقِّ حسابك أو فعِّل كود اشتراك من صفحة الباقات للمتابعة.`;
  }
  return `${modelLabel} requires a ChatPhoton Pro plan. Upgrade or redeem an activation code on /pricing to unlock all Pro models.`;
}

export function buildQuotaExceededMessage(params: {
  readonly plan: SubscriptionPlan;
  readonly isProModelBucket: boolean;
  readonly limit: number;
  readonly resetAt: string;
  readonly locale?: Locale;
}): string {
  const locale = params.locale === "ar" ? "ar" : "en";
  const resetFormatted = formatUtcResetTime(params.resetAt, locale);

  if (locale === "ar") {
    if (params.plan === "free") {
      return `لقد استهلكت الحد اليومي للباقة المجانية (${params.limit} رسائل/يوم). يتجدد الرصيد عند ${resetFormatted}، أو يمكنك الترقية إلى باقة Pro للحصول على 120 رسالة Fast + 40 رسالة Pro يومياً بحصتين منفصلتين.`;
    }
    const bucketLabel = params.isProModelBucket
      ? "نماذج Pro"
      : "النماذج السريعة";
    return `تم الوصول إلى حد الاستخدام العادل اليومي لـ ${bucketLabel} (${params.limit} رسالة/يوم). سيتجدد رصيدك تلقائياً عند ${resetFormatted}.`;
  }

  if (params.plan === "free") {
    return `You have reached your Free daily limit (${params.limit} messages/day). Your quota resets at ${resetFormatted}, or upgrade to Pro for 120 Fast + 40 Pro messages/day in separate buckets.`;
  }

  const bucketName = params.isProModelBucket ? "Pro models" : "fast models";
  return `You have reached today's Fair-Use limit for ${bucketName} (${params.limit} messages/day). Your daily quota resets automatically at ${resetFormatted}.`;
}
