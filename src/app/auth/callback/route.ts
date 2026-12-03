import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { isConfigured } from "@/lib/security/env";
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

function isEmailOtpType(value: string | null): value is EmailOtpType {
  return value !== null && ALLOWED_OTP_TYPES.has(value as EmailOtpType);
}

function isCanonicalConflictError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /canonical_email_exists|idx_profiles_canonical_email_unique|database error saving new user/i.test(
    message,
  );
}

function buildLoginErrorUrl(
  request: NextRequest,
  errorCode: string,
  nextPath: string,
): URL {
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("error", errorCode);
  if (nextPath !== "/") {
    loginUrl.searchParams.set("next", nextPath);
  }
  return loginUrl;
}

/**
 * Supabase PKCE (Google OAuth) & Email OTP callback route (`/auth/callback`).
 * Exchanges `code` or verifies `token_hash` + `type` on the server, sets
 * HttpOnly/SSR session cookies, and redirects only to sanitized internal paths.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const oauthError = searchParams.get("error");
  const oauthErrorDesc = searchParams.get("error_description");
  const nextPath = sanitizeRedirectPath(searchParams.get("next"), "/");

  if (!isConfigured.supabase()) {
    return NextResponse.redirect(
      buildLoginErrorUrl(request, "unconfigured", nextPath),
    );
  }

  if (oauthError) {
    if (oauthError === "access_denied") {
      return NextResponse.redirect(
        buildLoginErrorUrl(request, "oauth_cancelled", nextPath),
      );
    }
    if (isCanonicalConflictError(oauthErrorDesc)) {
      return NextResponse.redirect(
        buildLoginErrorUrl(request, "canonical_gmail_conflict", nextPath),
      );
    }
    return NextResponse.redirect(
      buildLoginErrorUrl(request, "auth_callback_failed", nextPath),
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(
      buildLoginErrorUrl(request, "unconfigured", nextPath),
    );
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const { data: userRes } = await supabase.auth.getUser();
      if (userRes.user) {
        return NextResponse.redirect(new URL(nextPath, request.url));
      }
    } else if (isCanonicalConflictError(error.message)) {
      return NextResponse.redirect(
        buildLoginErrorUrl(request, "canonical_gmail_conflict", nextPath),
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
      return NextResponse.redirect(new URL(target, request.url));
    }
  }

  return NextResponse.redirect(
    buildLoginErrorUrl(request, "auth_callback_failed", nextPath),
  );
}
