"use server";

import { redirect } from "next/navigation";

import { getMissingEnvKeys, getServerEnv, isConfigured } from "@/lib/security/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  accountEmailCandidates,
  forgotPasswordSchema,
  loginSchema,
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

  const [typedEmail, dotlessEmail] = accountEmailCandidates(parsed.data.email);
  const { password } = parsed.data;
  let { error } = await supabase.auth.signInWithPassword({ email: typedEmail!, password });
  // Only "wrong email or password" can mean the account is stored without dots.
  if (dotlessEmail && error?.code === "invalid_credentials") {
    ({ error } = await supabase.auth.signInWithPassword({ email: dotlessEmail, password }));
  }

  if (error) {
    return {
      status: "error",
      message: error.message,
    };
  }

  redirect(sanitizeRedirectPath(parsed.data.next));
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
      },
      emailRedirectTo: callbackUrl.toString(),
    },
  });

  if (error) {
    return {
      status: "error",
      message: error.message,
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

  const redirectTo = callbackUrl.toString();
  const [typedEmail, dotlessEmail] = accountEmailCandidates(parsed.data.email);

  // Supabase never says whether an address has an account, so ask for both; only
  // an existing account gets an email. The typed address goes last because an
  // untagged link always uses the most recent PKCE verifier.
  if (dotlessEmail) {
    const tagged = await createSupabaseServerClient({ tagEmailLinks: true });
    const dotless = await tagged?.auth.resetPasswordForEmail(dotlessEmail, { redirectTo });
    if (dotless?.error) {
      return { status: "error", message: dotless.error.message };
    }
  }

  const { error } = await supabase.auth.resetPasswordForEmail(typedEmail!, { redirectTo });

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
