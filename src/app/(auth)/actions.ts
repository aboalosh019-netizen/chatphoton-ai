"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getMissingEnvKeys, getServerEnv, isConfigured } from "@/lib/security/env";
import { checkDistributedRateLimit } from "@/lib/security/rate-limit";
import { checkCanonicalGmailConflict } from "@/lib/supabase/anti-farming";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  DUPLICATE_GMAIL_ACCOUNT_MESSAGE,
  GMAIL_ONLY_SIGNUP_MESSAGE,
  canonicalizeEmail,
  forgotPasswordSchema,
  loginSchema,
  mapSignUpAuthError,
  resetPasswordSchema,
  sanitizeRedirectPath,
  signUpSchema,
} from "@/lib/validation/auth";

export interface AuthActionState {
  readonly status:
    | "idle"
    | "error"
    | "verification_sent"
    | "reset_sent"
    | "unconfigured";
  readonly message?: string;
  readonly missingKeys?: readonly string[];
}



function unconfiguredState(): AuthActionState {
  return {
    status: "unconfigured",
    missingKeys: getMissingEnvKeys("supabase"),
  };
}

export async function loginAction(
  _prevState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!isConfigured.supabase()) {
    return unconfiguredState();
  }

  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") || undefined,
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: parsed.error.issues[0]?.message ?? "Invalid credentials.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return unconfiguredState();

  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    return {
      status: "error",
      message: error.message,
    };
  }

  redirect(sanitizeRedirectPath(parsed.data.next));
}

async function resolveClientIp(): Promise<string> {
  try {
    const reqHeaders = await headers();
    const forwarded = reqHeaders.get("x-forwarded-for");
    if (forwarded) {
      const firstIp = forwarded.split(",")[0]?.trim();
      if (firstIp) return firstIp;
    }
    const realIp = reqHeaders.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  } catch {
    // Fallback when invoked outside an active HTTP request context (e.g. tests).
  }
  return "unknown";
}

export async function signUpAction(
  _prevState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!isConfigured.supabase()) {
    return unconfiguredState();
  }

  const parsed = signUpSchema.safeParse({
    displayName: formData.get("displayName"),
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") || undefined,
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: parsed.error.issues[0]?.message ?? "Invalid registration details.",
    };
  }

  const canonicalEmail = canonicalizeEmail(parsed.data.email);
  if (!canonicalEmail) {
    return {
      status: "error",
      message: GMAIL_ONLY_SIGNUP_MESSAGE,
    };
  }

  // Throttle automated account-farming bursts per IP and per canonical Gmail inbox
  const clientIp = await resolveClientIp();
  const [ipRateLimit, emailRateLimit] = await Promise.all([
    checkDistributedRateLimit(`auth:signup:ip:${clientIp}`, {
      limit: 8,
      windowMs: 15 * 60_000,
    }),
    checkDistributedRateLimit(`auth:signup:gmail:${canonicalEmail}`, {
      limit: 4,
      windowMs: 15 * 60_000,
    }),
  ]);

  if (!ipRateLimit.allowed || !emailRateLimit.allowed) {
    const retryAfter = Math.max(
      ipRateLimit.retryAfterSeconds,
      emailRateLimit.retryAfterSeconds,
    );
    return {
      status: "error",
      message: `Too many registration attempts. Please wait ${retryAfter}s or continue with Google.`,
    };
  }

  // Application-layer canonical Gmail uniqueness pre-check (blocks `.` and `+alias` duplicates)
  const conflictCheck = await checkCanonicalGmailConflict(parsed.data.email);
  if (conflictCheck.conflict) {
    return {
      status: "error",
      message: DUPLICATE_GMAIL_ACCOUNT_MESSAGE,
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return unconfiguredState();

  const appUrl = getServerEnv().NEXT_PUBLIC_APP_URL;
  const safeNext = sanitizeRedirectPath(parsed.data.next);
  const callbackUrl = new URL("/auth/callback", appUrl);
  if (safeNext !== "/") {
    callbackUrl.searchParams.set("next", safeNext);
  }

  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: {
        display_name: parsed.data.displayName,
        canonical_email: canonicalEmail,
      },
      emailRedirectTo: callbackUrl.toString(),
    },
  });

  if (error) {
    return {
      status: "error",
      message: mapSignUpAuthError(error.message),
    };
  }

  // When Supabase email confirmation is enabled, GoTrue masks exact-email duplicates
  // by returning a synthetic user record with an empty `identities` array.
  if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
    return {
      status: "error",
      message: DUPLICATE_GMAIL_ACCOUNT_MESSAGE,
    };
  }

  // When email confirmation is disabled in Supabase, `session` is returned immediately.
  if (data.session) {
    redirect(safeNext);
  }

  return { status: "verification_sent" };
}

export async function forgotPasswordAction(
  _prevState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!isConfigured.supabase()) {
    return unconfiguredState();
  }

  const parsed = forgotPasswordSchema.safeParse({
    email: formData.get("email"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: parsed.error.issues[0]?.message ?? "Enter a valid email address.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return unconfiguredState();

  const appUrl = getServerEnv().NEXT_PUBLIC_APP_URL;
  const callbackUrl = new URL("/auth/callback", appUrl);
  callbackUrl.searchParams.set("next", "/reset-password");

  const { error } = await supabase.auth.resetPasswordForEmail(
    parsed.data.email,
    {
      redirectTo: callbackUrl.toString(),
    },
  );

  if (error) {
    return {
      status: "error",
      message: error.message,
    };
  }

  return { status: "reset_sent" };
}

export async function resetPasswordAction(
  _prevState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!isConfigured.supabase()) {
    return unconfiguredState();
  }

  const parsed = resetPasswordSchema.safeParse({
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: parsed.error.issues[0]?.message ?? "Invalid password.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return unconfiguredState();

  const { data: userRes, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userRes.user) {
    return {
      status: "error",
      message: "Your recovery session has expired. Request a new password reset link.",
    };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    return {
      status: "error",
      message: error.message,
    };
  }

  redirect("/");
}

export async function signOutAction(): Promise<void> {
  if (isConfigured.supabase()) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
  }
  redirect("/login");
}
