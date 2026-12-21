import "server-only";

import { createClient, type User } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

import type { Locale } from "@/config/i18n";
import {
  PLAN_LIMITS,
  TRIAL_LIMITS,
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

const GMAIL_LOCAL_REGEX = /^[a-z0-9]+(\.[a-z0-9]+)*$/;

export function getClientIp(req: NextRequest): string {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export function normalizeGmail(rawEmail: string): {
  valid: boolean;
  normalized: string | null;
} {
  const cleaned = rawEmail.trim().toLowerCase();
  const parts = cleaned.split("@");
  if (parts.length !== 2) {
    return { valid: false, normalized: null };
  }

  const [localPart, domainPart] = parts;
  if (domainPart !== "gmail.com") {
    return { valid: false, normalized: null };
  }
  if (!localPart || localPart.includes("+") || !GMAIL_LOCAL_REGEX.test(localPart)) {
    return { valid: false, normalized: null };
  }

  const normalizedLocal = localPart.replace(/\./g, "");
  if (!normalizedLocal) {
    return { valid: false, normalized: null };
  }

  return { valid: true, normalized: `${normalizedLocal}@gmail.com` };
}

export function normalizeEmail(rawEmail: string): {
  normalized: string;
  isDisposable: boolean;
} {
  const gmail = normalizeGmail(rawEmail);
  if (gmail.valid && gmail.normalized) {
    return { normalized: gmail.normalized, isDisposable: false };
  }
  return { normalized: rawEmail.trim().toLowerCase(), isDisposable: true };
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
    user,
    isPaidPro,
    isProModel,
    modelLabel,
    lastMessageText,
    imageAttachmentCount = 0,
    locale = "en",
  } = params;

  // 1. الحد الأقصى للصور المرفقة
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

  // 2. مشترك Pro المدفوع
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

  // 3. تأكيد البريد مطلوب للمستخدم المجاني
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

  // 4. تجربة نموذج Pro للمستخدم المجاني (3 رسائل فقط، Gmail حصراً، 700 حرف، 300 توكن)
  if (isProModel) {
    const resolvedLabel =
      modelLabel || (locale === "ar" ? "نموذج Pro" : "Pro model");

    const gmailCheck = normalizeGmail(user.email);
    if (!gmailCheck.valid || !gmailCheck.normalized) {
      return {
        allowed: false,
        status: 403,
        code: "PRO_REQUIRED",
        error:
          locale === "ar"
            ? "التجربة المجانية لنموذج Pro (3 رسائل) متاحة لحسابات @gmail.com فقط بدون علامة (+). رقِّ حسابك إلى Pro للمتابعة."
            : "The 3-message Pro trial is available for verified @gmail.com accounts only (without '+' aliases). Upgrade to Pro to continue.",
      };
    }

    // التحقق من طول الإدخال قبل خصم رسالة تجريبية
    if (lastMessageText.length > TRIAL_MAX_CHARS) {
      return {
        allowed: false,
        status: 400,
        code: "VALIDATION_ERROR",
        error:
          locale === "ar"
            ? `الحد الأقصى لطول الرسالة في التجربة المجانية لنموذج Pro هو ${TRIAL_MAX_CHARS} حرف.`
            : `Messages during the Pro trial are limited to ${TRIAL_MAX_CHARS} characters.`,
      };
    }

    const hasAdminEnv = Boolean(
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
        process.env.SUPABASE_SERVICE_ROLE_KEY,
    );

    if (!hasAdminEnv) {
      return {
        allowed: false,
        status: 403,
        code: "PRO_REQUIRED",
        error:
          locale === "ar"
            ? `نموذج ${resolvedLabel} متاح لمشتركي Pro حالياً.`
            : `${resolvedLabel} requires a Pro subscription.`,
      };
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
      "consume_pro_trial_message",
      {
        p_user_id: user.id,
        p_normalized_email: gmailCheck.normalized,
        p_limit: TRIAL_MAX_MESSAGES,
      },
    );

    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (!rpcError && row?.allowed === true) {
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

    return {
      allowed: false,
      status: 403,
      code: "PRO_REQUIRED",
      error:
        locale === "ar"
          ? `انتهت رسائلك التجريبية الثلاث لنموذج ${resolvedLabel}. رقِّ حسابك إلى باقة Pro للاستمرار.`
          : `You have used all ${TRIAL_MAX_MESSAGES} free trial messages for ${resolvedLabel}. Upgrade to Pro to continue.`,
    };
  }

  // 5. الباقة المجانية العادية (Gemini)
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
  _userId: string,
  userEmail: string | null | undefined,
  // Kept for call-site compatibility (quotas.ts passes its request clock); trial status here is message-count based, not time-based.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _now: Date = new Date(),
): Promise<TrialStatusSummary | null> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return null;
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

  const gmailCheck = normalizeGmail(userEmail);
  if (!gmailCheck.valid || !gmailCheck.normalized) {
    return {
      status: "ineligible",
      messagesUsed: 0,
      messagesLimit: TRIAL_MAX_MESSAGES,
      messagesRemaining: 0,
      expiresAt: null,
    };
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const { data: claim } = await supabaseAdmin
      .from("pro_trial_claims")
      .select("messages_used")
      .eq("normalized_email", gmailCheck.normalized)
      .maybeSingle();

    if (claim) {
      const used = Number(claim.messages_used ?? 0);
      const remaining = Math.max(0, TRIAL_MAX_MESSAGES - used);
      return {
        status: remaining > 0 ? "active" : "exhausted",
        messagesUsed: used,
        messagesLimit: TRIAL_MAX_MESSAGES,
        messagesRemaining: remaining,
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
