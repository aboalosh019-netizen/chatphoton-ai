import "server-only";

import { createClient, type User } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

import type { TrialStatusSummary } from "@/config/plans";

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

const TRIAL_HOURS = 7;
const TRIAL_MAX_MESSAGES = 15;
const MAX_TRIALS_PER_IP_24H = 2;
const FREE_MAX_CHARS = 1000;

const DISPOSABLE_DOMAINS = new Set([
  "tempmail.com", "temp-mail.org", "guerrillamail.com", "10minutemail.com",
  "mailinator.com", "yopmail.com", "throwawaymail.com", "trashmail.com",
  "sharklasers.com", "getnada.com", "mohmal.com", "dispostable.com"
]);

export function getClientIp(req: NextRequest): string {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export function normalizeEmail(rawEmail: string): { normalized: string; isDisposable: boolean } {
  const [localPart = "", domainPart = ""] = rawEmail.trim().toLowerCase().split("@");
  const isDisposable = DISPOSABLE_DOMAINS.has(domainPart);

  let cleanLocal = localPart.split("+")[0] ?? "";
  if (domainPart === "gmail.com" || domainPart === "googlemail.com") {
    cleanLocal = cleanLocal.replace(/\./g, "");
  }

  return { normalized: `${cleanLocal}@${domainPart}`, isDisposable };
}

export type GuardResult =
  | { allowed: true; tier: "pro" | "trial" | "free"; maxTokens: number; contextWindow: number }
  | { allowed: false; status: number; error: string };

export async function verifyUserAccess(params: {
  req: NextRequest;
  user: User;
  isPaidPro: boolean;
  isProModel: boolean;
  lastMessageText: string;
}): Promise<GuardResult> {
  const { req, user, isPaidPro, isProModel, lastMessageText } = params;

  if (isPaidPro) {
    return { allowed: true, tier: "pro", maxTokens: 2048, contextWindow: 12 };
  }

  if (!user.email_confirmed_at || !user.email) {
    return {
      allowed: false,
      status: 403,
      error: "يرجى تأكيد بريدك الإلكتروني أولاً لاستخدام المحادثة.",
    };
  }

  const supabaseAdmin = getSupabaseAdmin();
  const ip = getClientIp(req);
  const { normalized, isDisposable } = normalizeEmail(user.email);

  let { data: trial } = await supabaseAdmin
    .from("user_trials")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!trial && !isDisposable) {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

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
      const expiresAt = new Date(Date.now() + TRIAL_HOURS * 60 * 60 * 1000).toISOString();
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

  if (trial && new Date(trial.trial_expires_at).getTime() > Date.now()) {
    const { data: consumed } = await supabaseAdmin.rpc("consume_trial_message", {
      p_user_id: user.id,
      p_limit: TRIAL_MAX_MESSAGES,
    });

    if (consumed) {
      return { allowed: true, tier: "trial", maxTokens: 1024, contextWindow: 8 };
    }
  }

  if (isProModel) {
    return {
      allowed: false,
      status: 403,
      error: "انتهت فترة التجربة المجانية (7 ساعات / 15 رسالة). قم بالترقية إلى Pro لاستخدام هذا النموذج.",
    };
  }

  if (lastMessageText.length > FREE_MAX_CHARS) {
    return {
      allowed: false,
      status: 400,
      error: `الحد الأقصى للرسالة في الباقة المجانية هو ${FREE_MAX_CHARS} حرف.`,
    };
  }

  return { allowed: true, tier: "free", maxTokens: 600, contextWindow: 6 };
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
