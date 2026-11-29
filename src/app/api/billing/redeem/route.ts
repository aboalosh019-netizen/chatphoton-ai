import { NextResponse, type NextRequest } from "next/server";

import {
  buildRateLimitHeaders,
  checkDistributedRateLimit,
} from "@/lib/security/rate-limit";
import { requireApiAuth } from "@/lib/supabase/auth-guard";
import { loadAccountUsageSnapshot } from "@/lib/supabase/quotas";
import {
  getRedeemErrorMessage,
  getRedeemSuccessMessage,
  isValidRedeemCodeFormat,
  normalizeRedeemCode,
  redeemCodeRequestSchema,
  type RedeemErrorCode,
} from "@/lib/validation/billing";

const KNOWN_REDEEM_ERRORS = new Set<RedeemErrorCode>([
  "INVALID_CODE",
  "EXPIRED_CODE",
  "ALREADY_REDEEMED",
  "CODE_EXHAUSTED",
]);

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;

  // Tight distributed rate limit on code redemption to prevent brute-forcing activation codes.
  const rateDecision = await checkDistributedRateLimit(
    `redeem:user:${user.id}`,
    {
      limit: 8,
      windowMs: 60_000,
    },
  );
  const rateHeaders = buildRateLimitHeaders(rateDecision);

  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message:
          "Too many activation attempts. Please wait a minute before trying again.",
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      },
      { status: 429, headers: rateHeaders },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400, headers: rateHeaders },
    );
  }

  const parsed = redeemCodeRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_CODE",
        message: getRedeemErrorMessage("INVALID_CODE", "en"),
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const { code: rawCode, locale } = parsed.data;
  const normalizedCode = normalizeRedeemCode(rawCode);

  if (!isValidRedeemCodeFormat(normalizedCode)) {
    return NextResponse.json(
      {
        error: "INVALID_CODE",
        message: getRedeemErrorMessage("INVALID_CODE", locale),
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const { data, error } = await supabase.rpc("redeem_pro_code", {
    p_user_id: user.id,
    p_code: normalizedCode,
  });

  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    return NextResponse.json(
      {
        error: "REDEEM_UNAVAILABLE",
        message:
          locale === "ar"
            ? "خدمة تفعيل الأكواد غير متاحة حالياً. تأكد من تطبيق الترحيل 003 في قاعدة البيانات."
            : "Code redemption is unavailable right now. Ensure Migration 003 is applied in Supabase.",
      },
      { status: 503, headers: rateHeaders },
    );
  }

  const result = data as Record<string, unknown>;

  if (result.ok !== true) {
    if (result.error === "RATE_LIMITED") {
      const retryAfterSeconds =
        typeof result.retry_after_seconds === "number"
          ? result.retry_after_seconds
          : 60;
      return NextResponse.json(
        {
          error: "RATE_LIMITED",
          message:
            locale === "ar"
              ? "عدد محاولات التفعيل كبير جداً. يرجى الانتظار قليلاً ثم المحاولة مجدداً."
              : "Too many activation attempts. Please wait before trying again.",
          retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            ...rateHeaders,
            "Retry-After": String(retryAfterSeconds),
          },
        },
      );
    }

    const rawErr =
      typeof result.error === "string" &&
      KNOWN_REDEEM_ERRORS.has(result.error as RedeemErrorCode)
        ? (result.error as RedeemErrorCode)
        : "INVALID_CODE";

    const status =
      rawErr === "ALREADY_REDEEMED" || rawErr === "CODE_EXHAUSTED" ? 409 : 400;

    return NextResponse.json(
      {
        error: rawErr,
        message: getRedeemErrorMessage(rawErr, locale),
      },
      { status, headers: rateHeaders },
    );
  }

  const durationDays =
    typeof result.duration_days === "number" ? result.duration_days : 30;
  const proExpiresAt =
    typeof result.pro_expires_at === "string" ? result.pro_expires_at : null;

  const updatedUsage = await loadAccountUsageSnapshot({
    supabase,
    userId: user.id,
    userEmail: user.email,
  });

  return NextResponse.json(
    {
      ok: true,
      plan: "pro" as const,
      durationDays,
      proExpiresAt,
      message: getRedeemSuccessMessage(durationDays, locale),
      usage: updatedUsage,
    },
    {
      status: 200,
      headers: {
        ...rateHeaders,
        "Cache-Control": "no-store",
      },
    },
  );
}
