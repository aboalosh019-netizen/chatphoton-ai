import "server-only";

import { createClient, type User } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

import type { Locale } from "@/config/i18n";
import {
  PLAN_LIMITS,
  TRIAL_LIMITS,
  buildProRequiredMessage,
  type TrialStatusSummary,
} from "@/config/plans";

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

export const TRIAL_HOURS = TRIAL_LIMITS.durationHours;
export const TRIAL_MAX_MESSAGES = TRIAL_LIMITS.totalFastMessages;
export const MAX_TRIALS_PER_IP_24H = 2;
export const FREE_MAX_CHARS = PLAN_LIMITS.free.maxInputChars;
export const TRIAL_MAX_CHARS = TRIAL_LIMITS.maxInputChars;
export const PRO_MAX_CHARS = PLAN_LIMITS.pro.maxInputChars;
export const MAX_IMAGES_PER_MESSAGE = PLAN_LIMITS.pro.maxImagesPerMessage;

const DISPOSABLE_DOMAINS = new Set([
  "tempmail.com",
  "temp-mail.org",
  "guerrillamail.com",
  "10minutemail.com",
  "mailinator.com",
  "yopmail.com",
  "throwawaymail.com",
  "trashmail.com",
  "sharklasers.com",
  "getnada.com",
  "mohmal.com",
  "dispostable.com",
]);

export function getClientIp(req: NextRequest): string {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export function normalizeEmail(rawEmail: string): {
  normalized: string;
  isDisposable: boolean;
} {
  const [localPart = "", domainPart = ""] = rawEmail
    .trim()
    .toLowerCase()
    .split("@");
  const isDisposable = DISPOSABLE_DOMAINS.has(domainPart);

  let cleanLocal = localPart.split("+")[0] ?? "";
  if (domainPart === "gmail.com" || domainPart === "googlemail.com") {
    cleanLocal = cleanLocal.replace(/\./g, "");
  }

  return { normalized: `${cleanLocal}@${domainPart}`, isDisposable };
}

export type GuardResult =
  | {
      allowed: true;
      tier: "pro" | "trial" | "free";
      maxTokens: number;
      contextWindow: number;
      maxContextTokens: number;
      maxContextChars: number;
      maxInputChars: number;
      maxImagesPerMessage: number;
    }
  | {
      allowed: false;
      status: number;
      code: "PRO_REQUIRED" | "VALIDATION_ERROR";
      error: string;
    };

export async function verifyUserAccess(params: {
  req: NextRequest;
  user: User;
  isPaidPro: boolean;
  isProModel: boolean;
  modelLabel?: string;
  lastMessageText: string;
  imageAttachmentCount?: number;
  locale?: Locale;
}): Promise<GuardResult> {
  const {
    req,
    user,
    isPaidPro,
    isProModel,
    modelLabel,
    lastMessageText,
    imageAttachmentCount = 0,
    locale = "en",
  } = params;

  // 1. Enforce max 2 image attachments per message across all tiers BEFORE burning quota.
  if (imageAttachmentCount > MAX_IMAGES_PER_MESSAGE) {
    return {
      allowed: false,
      status: 400,
      code: "VALIDATION_ERROR",
      error:
        locale === "ar"
          ? `الحد الأقصى للصور المرفقة هو صورتان (${MAX_IMAGES_PER_MESSAGE}) في كل رسالة.`
          : `You can attach up to ${MAX_IMAGES_PER_MESSAGE} images per message.`,
    };
  }

  // 2. Paid Pro tier: 4,000-char input cap, 8,000-token context window (32,000 chars), maxTokens = 2000.
  if (isPaidPro) {
    if (lastMessageText.length > PRO_MAX_CHARS) {
      return {
        allowed: false,
        status: 400,
        code: "VALIDATION_ERROR",
        error:
          locale === "ar"
            ? `الحد الأقصى لطول الرسالة في باقة Pro هو ${PRO_MAX_CHARS.toLocaleString("en-US")} حرف.`
            : `Messages on the Pro plan are limited to ${PRO_MAX_CHARS.toLocaleString("en-US")} characters.`,
      };
    }

    return {
      allowed: true,
      tier: "pro",
      maxTokens: PLAN_LIMITS.pro.maxOutputTokens,
      contextWindow: PLAN_LIMITS.pro.maxContextMessages,
      maxContextTokens: PLAN_LIMITS.pro.maxEstimatedContextTokens,
      maxContextChars: PLAN_LIMITS.pro.maxContextChars,
      maxInputChars: PRO_MAX_CHARS,
      maxImagesPerMessage: MAX_IMAGES_PER_MESSAGE,
    };
  }

  // 3. Strictly block ALL Pro models (including Venice Uncensored 1.2) for non-Pro users
  //    (both Free AND 7-hour Trial) BEFORE touching trial counters or upstream APIs.
  if (isProModel) {
    const resolvedLabel =
      modelLabel || (locale === "ar" ? "هذا النموذج" : "This model");
    return {
      allowed: false,
      status: 403,
      code: "PRO_REQUIRED",
      error: buildProRequiredMessage(resolvedLabel, locale),
    };
  }

  // 4. Require confirmed email for non-Pro users.
  if (!user.email_confirmed_at || !user.email) {
    return {
      allowed: false,
      status: 403,
      code: "VALIDATION_ERROR",
      error:
        locale === "ar"
          ? "يرجى تأكيد بريدك الإلكتروني أولاً لاستخدام المحادثة."
          : "Please confirm your email address first before starting a chat.",
    };
  }

  // 5. Evaluate one-time 7-hour Fast-only Trial (15 messages, 2,000-char cap, 4,000-token context, maxTokens = 1024).
  const hasAdminEnv = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );

  if (hasAdminEnv) {
    const supabaseAdmin = getSupabaseAdmin();
    const ip = getClientIp(req);
    const { normalized, isDisposable } = normalizeEmail(user.email);

    let { data: trial } = await supabaseAdmin
      .from("user_trials")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    if (!trial && !isDisposable) {
      const since24h = new Date(
        Date.now() - 24 * 60 * 60 * 1000,
      ).toISOString();

      const [{ count: ipCount }, { data: emailUsed }] = await Promise.all([
        supabaseAdmin
          .from("user_trials")
          .select("*", { count: "exact", head: true })
          .eq("signup_ip", ip)
          .gte("created_at", since24h),
        supabaseAdmin
          .from("user_trials")
          .select("user_id")
          .eq("normalized_email", normalized)
          .maybeSingle(),
      ]);

      if (!emailUsed && (ipCount ?? 0) < MAX_TRIALS_PER_IP_24H) {
        // Validate trial input char limit BEFORE inserting/consuming trial quota.
        if (lastMessageText.length > TRIAL_MAX_CHARS) {
          return {
            allowed: false,
            status: 400,
            code: "VALIDATION_ERROR",
            error:
              locale === "ar"
                ? `الحد الأقصى لطول الرسالة خلال فترة التجربة المجانية هو ${TRIAL_MAX_CHARS.toLocaleString("en-US")} حرف.`
                : `Messages during the Free Trial are limited to ${TRIAL_MAX_CHARS.toLocaleString("en-US")} characters.`,
          };
        }

        const expiresAt = new Date(
          Date.now() + TRIAL_HOURS * 60 * 60 * 1000,
        ).toISOString();
        const { data: created } = await supabaseAdmin
          .from("user_trials")
          .insert({
            user_id: user.id,
            normalized_email: normalized,
            signup_ip: ip,
            trial_expires_at: expiresAt,
          })
          .select("*")
          .single();

        trial = created;
      }
    }

    if (
      trial &&
      new Date(trial.trial_expires_at).getTime() > Date.now() &&
      Number(trial.trial_messages_used ?? 0) < TRIAL_MAX_MESSAGES
    ) {
      // Check 2,000-char limit BEFORE consuming one of the 15 trial messages.
      if (lastMessageText.length > TRIAL_MAX_CHARS) {
        return {
          allowed: false,
          status: 400,
          code: "VALIDATION_ERROR",
          error:
            locale === "ar"
              ? `الحد الأقصى لطول الرسالة خلال فترة التجربة المجانية هو ${TRIAL_MAX_CHARS.toLocaleString("en-US")} حرف.`
              : `Messages during the Free Trial are limited to ${TRIAL_MAX_CHARS.toLocaleString("en-US")} characters.`,
        };
      }

      const { data: consumed } = await supabaseAdmin.rpc(
        "consume_trial_message",
        {
          p_user_id: user.id,
          p_limit: TRIAL_MAX_MESSAGES,
        },
      );

      if (consumed) {
        return {
          allowed: true,
          tier: "trial",
          maxTokens: TRIAL_LIMITS.maxOutputTokens,
          contextWindow: TRIAL_LIMITS.maxContextMessages,
          maxContextTokens: TRIAL_LIMITS.maxEstimatedContextTokens,
          maxContextChars: TRIAL_LIMITS.maxContextChars,
          maxInputChars: TRIAL_MAX_CHARS,
          maxImagesPerMessage: MAX_IMAGES_PER_MESSAGE,
        };
      }
    }
  }

  // 6. Standard Free tier: 1,000-char input cap, 4,000-token context window (16,000 chars), maxTokens = 1024.
  if (lastMessageText.length > FREE_MAX_CHARS) {
    return {
      allowed: false,
      status: 400,
      code: "VALIDATION_ERROR",
      error:
        locale === "ar"
          ? `الحد الأقصى لطول الرسالة في الباقة المجانية هو ${FREE_MAX_CHARS.toLocaleString("en-US")} حرف.`
          : `Messages on the Free plan are limited to ${FREE_MAX_CHARS.toLocaleString("en-US")} characters.`,
    };
  }

  return {
    allowed: true,
    tier: "free",
    maxTokens: PLAN_LIMITS.free.maxOutputTokens,
    contextWindow: PLAN_LIMITS.free.maxContextMessages,
    maxContextTokens: PLAN_LIMITS.free.maxEstimatedContextTokens,
    maxContextChars: PLAN_LIMITS.free.maxContextChars,
    maxInputChars: FREE_MAX_CHARS,
    maxImagesPerMessage: MAX_IMAGES_PER_MESSAGE,
  };
}

export async function loadUserTrialSummary(
  userId: string,
  userEmail: string | null | undefined,
  now: Date = new Date(),
): Promise<TrialStatusSummary | null> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return null;
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const { data: trial } = await supabaseAdmin
      .from("user_trials")
      .select("trial_expires_at, trial_messages_used")
      .eq("user_id", userId)
      .maybeSingle();

    if (trial) {
      const used = Number(trial.trial_messages_used ?? 0);
      const expiresAt =
        typeof trial.trial_expires_at === "string"
          ? trial.trial_expires_at
          : null;
      const notExpired =
        expiresAt !== null && Date.parse(expiresAt) > now.getTime();
      const remaining = Math.max(0, TRIAL_MAX_MESSAGES - used);
      const isActive = notExpired && remaining > 0;

      return {
        status: isActive ? "active" : "exhausted",
        messagesUsed: used,
        messagesLimit: TRIAL_MAX_MESSAGES,
        messagesRemaining: isActive ? remaining : 0,
        expiresAt,
      };
    }

    if (!userEmail) {
      return {
        status: "ineligible",
        messagesUsed: 0,
        messagesLimit: TRIAL_MAX_MESSAGES,
        messagesRemaining: 0,
        expiresAt: null,
      };
    }

    const { normalized, isDisposable } = normalizeEmail(userEmail);
    if (isDisposable) {
      return {
        status: "ineligible",
        messagesUsed: 0,
        messagesLimit: TRIAL_MAX_MESSAGES,
        messagesRemaining: 0,
        expiresAt: null,
      };
    }

    const { data: emailUsed } = await supabaseAdmin
      .from("user_trials")
      .select("user_id")
      .eq("normalized_email", normalized)
      .maybeSingle();

    if (emailUsed) {
      return {
        status: "ineligible",
        messagesUsed: 0,
        messagesLimit: TRIAL_MAX_MESSAGES,
        messagesRemaining: 0,
        expiresAt: null,
      };
    }

    return {
      status: "eligible",
      messagesUsed: 0,
      messagesLimit: TRIAL_MAX_MESSAGES,
      messagesRemaining: TRIAL_MAX_MESSAGES,
      expiresAt: null,
    };
  } catch {
    return null;
  }
}
