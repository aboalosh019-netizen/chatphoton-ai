import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { isConfigured } from "@/lib/security/env";
import {
  buildRateLimitHeaders,
  checkDistributedRateLimit,
  resolveVerifiedPlatformIpKey,
  ROUTE_RATE_LIMITS,
} from "@/lib/security/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sanitizeRedirectPath } from "@/lib/validation/auth";

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

/** Added by Supabase to tagged links (see `tagEmailLinks`). */
const PKCE_FLOW_ID_PARAM = "sb_flow_id";

const CALLBACK_FORBIDDEN_CHAR_REGEX = /[\u0000-\u001F\u007F\uFFFD]/;

function isEmailOtpType(value: string | null): value is EmailOtpType {
  return value !== null && ALLOWED_OTP_TYPES.has(value as EmailOtpType);
}

/**
 * Independently enforces same-origin navigation against `trustedOrigin`
 * before issuing any HTTP redirect from `/auth/callback`.
 */
function buildSafeCallbackRedirectUrl(
  candidatePath: string,
  trustedOrigin: string,
): URL {
  const safeRoot = new URL("/", trustedOrigin);

  if (
    !candidatePath ||
    CALLBACK_FORBIDDEN_CHAR_REGEX.test(candidatePath) ||
    candidatePath.includes("\\") ||
    !candidatePath.startsWith("/") ||
    candidatePath.startsWith("//")
  ) {
    return safeRoot;
  }

  let decodedCandidate: string;
  try {
    decodedCandidate = decodeURIComponent(candidatePath);
  } catch {
    return safeRoot;
  }

  if (
    CALLBACK_FORBIDDEN_CHAR_REGEX.test(decodedCandidate) ||
    decodedCandidate.includes("\\")
  ) {
    return safeRoot;
  }

  let destination: URL;
  try {
    destination = new URL(candidatePath, safeRoot.origin);
  } catch {
    return safeRoot;
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(destination.pathname);
  } catch {
    return safeRoot;
  }

  if (
    destination.origin !== safeRoot.origin ||
    destination.username !== "" ||
    destination.password !== "" ||
    !destination.pathname.startsWith("/") ||
    destination.pathname.startsWith("//") ||
    destination.pathname.includes("\\") ||
    !decodedPathname.startsWith("/") ||
    decodedPathname.startsWith("//") ||
    decodedPathname.includes("\\") ||
    CALLBACK_FORBIDDEN_CHAR_REGEX.test(decodedPathname)
  ) {
    return safeRoot;
  }

  return destination;
}

/**
 * Supabase PKCE & Email OTP callback route (`/auth/callback`).
 * Exchanges `code` or verifies `token_hash` + `type` on the server, sets
 * HttpOnly/SSR session cookies, and redirects only to sanitized internal paths.
 */
export async function GET(request: NextRequest) {
  const globalDecision = await checkDistributedRateLimit(
    "auth:callback:global",
    ROUTE_RATE_LIMITS.authCallbackGlobal,
  );
  if (!globalDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many authentication callback requests. Please try again shortly.",
        retryAfterSeconds: globalDecision.retryAfterSeconds,
      },
      { status: 429, headers: buildRateLimitHeaders(globalDecision) },
    );
  }

  const verifiedIpHash = resolveVerifiedPlatformIpKey(request.headers);
  if (verifiedIpHash) {
    const ipDecision = await checkDistributedRateLimit(
      `auth:callback:ip:${verifiedIpHash}`,
      ROUTE_RATE_LIMITS.authCallbackIp,
    );
    if (!ipDecision.allowed) {
      return NextResponse.json(
        {
          error: "RATE_LIMITED",
          message: "Too many authentication callback requests. Please try again shortly.",
          retryAfterSeconds: ipDecision.retryAfterSeconds,
        },
        { status: 429, headers: buildRateLimitHeaders(ipDecision) },
      );
    }
  }

  const { searchParams } = request.nextUrl;
  const trustedOrigin = request.nextUrl.origin;
  const rawNext = searchParams.get("next");
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const nextPath =
    rawNext !== null &&
    (CALLBACK_FORBIDDEN_CHAR_REGEX.test(rawNext) || rawNext.includes("\\"))
      ? "/"
      : sanitizeRedirectPath(rawNext, "/");

  if (!isConfigured.supabase()) {
    return NextResponse.redirect(
      buildSafeCallbackRedirectUrl("/login?error=unconfigured", trustedOrigin),
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(
      buildSafeCallbackRedirectUrl("/login?error=unconfigured", trustedOrigin),
    );
  }

  if (code) {
    const flowId = searchParams.get(PKCE_FLOW_ID_PARAM);
    const { error } = await supabase.auth.exchangeCodeForSession(
      code,
      flowId ? { flowId } : undefined,
    );
    if (!error) {
      return NextResponse.redirect(
        buildSafeCallbackRedirectUrl(nextPath, trustedOrigin),
      );
    }
  } else if (tokenHash && isEmailOtpType(rawType)) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: rawType,
    });
    if (!error) {
      const target =
        rawType === "recovery" && nextPath === "/" ? "/reset-password" : nextPath;
      return NextResponse.redirect(
        buildSafeCallbackRedirectUrl(target, trustedOrigin),
      );
    }
  }

  return NextResponse.redirect(
    buildSafeCallbackRedirectUrl(
      "/login?error=auth_callback_failed",
      trustedOrigin,
    ),
  );
}
