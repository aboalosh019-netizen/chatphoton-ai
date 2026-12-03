"use client";

import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Info,
  Languages,
  Loader2,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useActionState, useState } from "react";

import {
  forgotPasswordAction,
  loginAction,
  resetPasswordAction,
  signUpAction,
  type AuthActionState,
} from "@/app/(auth)/actions";
import { useLocale } from "@/components/providers/locale-provider";
import { LegalFooterLinks } from "@/components/settings/legal-document-view";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { sanitizeRedirectPath } from "@/lib/validation/auth";

export type AuthMode = "login" | "signup" | "forgot" | "reset";

function GoogleMarkIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v2.98h3.86c2.26-2.09 3.56-5.17 3.56-8.8Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-2.98c-1.08.72-2.45 1.16-4.07 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.31c-.24-.72-.38-1.49-.38-2.31s.14-1.59.38-2.31V6.6H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.4l3.99-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.6l3.99 3.09c.95-2.85 3.6-4.94 6.72-4.94Z"
      />
    </svg>
  );
}

function selectAction(mode: AuthMode) {
  switch (mode) {
    case "login":
      return loginAction;
    case "signup":
      return signUpAction;
    case "forgot":
      return forgotPasswordAction;
    case "reset":
      return resetPasswordAction;
  }
}

function AuthStatusBanner({
  state,
  urlError,
  oauthUnconfigured,
  oauthErrorMessage,
}: {
  readonly state: AuthActionState;
  readonly urlError: string | null;
  readonly oauthUnconfigured: boolean;
  readonly oauthErrorMessage: string | null;
}) {
  const { t } = useLocale();

  if (state.status === "verification_sent") {
    return (
      <div
        role="status"
        className="border-success/40 bg-success/10 flex items-start gap-2.5 rounded-xl border p-3.5 text-xs"
      >
        <CheckCircle2 className="text-success mt-0.5 size-4 shrink-0" />
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">
            {t.auth.verificationSentTitle}
          </p>
          <p className="text-muted-foreground leading-relaxed">
            {t.auth.verificationSentDesc}
          </p>
        </div>
      </div>
    );
  }

  if (state.status === "reset_sent") {
    return (
      <div
        role="status"
        className="border-success/40 bg-success/10 flex items-start gap-2.5 rounded-xl border p-3.5 text-xs"
      >
        <CheckCircle2 className="text-success mt-0.5 size-4 shrink-0" />
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{t.auth.resetSentTitle}</p>
          <p className="text-muted-foreground leading-relaxed">
            {t.auth.resetSentDesc}
          </p>
        </div>
      </div>
    );
  }

  if (
    state.status === "unconfigured" ||
    urlError === "unconfigured" ||
    oauthUnconfigured
  ) {
    return (
      <div
        role="status"
        className="border-accent-blue/35 bg-muted/50 flex items-start gap-2.5 rounded-xl border p-3 text-xs"
      >
        <Info className="text-accent-blue mt-0.5 size-4 shrink-0" />
        <div className="space-y-1">
          <p className="text-muted-foreground leading-relaxed">
            {t.auth.unconfiguredAuthNotice}
          </p>
          {state.missingKeys && state.missingKeys.length > 0 && (
            <p className="font-mono text-[11px] text-foreground">
              {state.missingKeys.join(", ")}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (oauthErrorMessage) {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/10 flex items-start gap-2.5 rounded-xl border p-3 text-xs"
      >
        <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" />
        <p className="text-foreground leading-relaxed">{oauthErrorMessage}</p>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/10 flex items-start gap-2.5 rounded-xl border p-3 text-xs"
      >
        <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" />
        <p className="text-foreground leading-relaxed">{state.message}</p>
      </div>
    );
  }

  if (urlError === "canonical_gmail_conflict") {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/10 flex items-start gap-2.5 rounded-xl border p-3 text-xs"
      >
        <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" />
        <p className="text-foreground leading-relaxed">
          {t.auth.canonicalGmailConflictBanner}
        </p>
      </div>
    );
  }

  if (urlError === "oauth_cancelled") {
    return (
      <div
        role="status"
        className="border-accent-blue/35 bg-muted/50 flex items-start gap-2.5 rounded-xl border p-3 text-xs"
      >
        <Info className="text-accent-blue mt-0.5 size-4 shrink-0" />
        <p className="text-muted-foreground leading-relaxed">
          {t.auth.oauthCancelledBanner}
        </p>
      </div>
    );
  }

  if (urlError === "auth_callback_failed") {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/10 flex items-start gap-2.5 rounded-xl border p-3 text-xs"
      >
        <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" />
        <p className="text-foreground leading-relaxed">
          {t.auth.callbackErrorBanner}
        </p>
      </div>
    );
  }

  return null;
}

function AuthCardInner({ mode }: { readonly mode: AuthMode }) {
  const { t, toggleLocale } = useLocale();
  const searchParams = useSearchParams();
  const nextParam = searchParams.get("next") ?? "";
  const urlError = searchParams.get("error");

  const [state, formAction, isPending] = useActionState(
    selectAction(mode),
    { status: "idle" as const },
  );
  const [isGooglePending, setIsGooglePending] = useState(false);
  const [oauthUnconfigured, setOauthUnconfigured] = useState(false);
  const [oauthErrorMessage, setOauthErrorMessage] = useState<string | null>(
    null,
  );

  const isBusy = isPending || isGooglePending;

  async function handleGoogleSignIn() {
    if (isBusy) return;
    setOauthErrorMessage(null);
    setOauthUnconfigured(false);

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setOauthUnconfigured(true);
      return;
    }

    setIsGooglePending(true);
    try {
      const callbackUrl = new URL("/auth/callback", window.location.origin);
      const safeNext = sanitizeRedirectPath(nextParam, "/");
      if (safeNext !== "/") {
        callbackUrl.searchParams.set("next", safeNext);
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callbackUrl.toString(),
          queryParams: {
            prompt: "select_account",
          },
        },
      });

      if (error) {
        setOauthErrorMessage(error.message || t.auth.oauthErrorBanner);
        setIsGooglePending(false);
      }
    } catch {
      setOauthErrorMessage(t.auth.oauthErrorBanner);
      setIsGooglePending(false);
    }
  }

  const title =
    mode === "signup"
      ? t.auth.signUpTitle
      : mode === "forgot"
        ? t.auth.forgotTitle
        : mode === "reset"
          ? t.auth.resetTitle
          : t.auth.signInTitle;

  const subtitle =
    mode === "signup"
      ? t.auth.signUpSubtitle
      : mode === "forgot"
        ? t.auth.forgotSubtitle
        : mode === "reset"
          ? t.auth.resetSubtitle
          : t.auth.signInSubtitle;

  const submitLabel =
    mode === "forgot"
      ? t.auth.sendResetLinkButton
      : mode === "reset"
        ? t.auth.updatePasswordButton
        : t.auth.continueButton;

  const hideFormAfterSuccess =
    state.status === "verification_sent" || state.status === "reset_sent";

  const showGooglePrimary =
    (mode === "login" || mode === "signup") && !hideFormAfterSuccess;

  return (
    <div className="w-full max-w-sm space-y-6">
      <div className="flex items-center justify-between">
        <Button asChild variant="ghost" size="sm" className="gap-1.5 px-2">
          <Link href="/">
            <ArrowLeft className="size-3.5 rtl:rotate-180" />
            <span>{t.auth.returnToWorkspace}</span>
          </Link>
        </Button>

        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={toggleLocale}
          className="gap-1"
        >
          <Languages className="size-3" />
          <span>{t.switchLanguageLabel}</span>
        </Button>
      </div>

      <div className="bg-card border-border shadow-raised space-y-5 rounded-2xl border p-6">
        <div className="space-y-2 text-center">
          <div className="flex justify-center">
            <NexaLogo showWordmark={false} size="lg" />
          </div>
          <h1 className="text-lg font-semibold text-foreground">{title}</h1>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {subtitle}
          </p>
        </div>

        <AuthStatusBanner
          state={state}
          urlError={urlError}
          oauthUnconfigured={oauthUnconfigured}
          oauthErrorMessage={oauthErrorMessage}
        />

        {showGooglePrimary && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Button
                type="button"
                variant="default"
                disabled={isBusy}
                onClick={handleGoogleSignIn}
                className="h-10 w-full gap-2.5 font-medium"
              >
                {isGooglePending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <span className="flex size-5 items-center justify-center rounded-full bg-white p-0.5 shadow-2xs">
                    <GoogleMarkIcon className="size-3.5" />
                  </span>
                )}
                <span>{t.auth.continueWithGoogle}</span>
              </Button>
              <p className="text-muted-foreground text-center text-[11px]">
                {t.auth.googleRecommendedHint}
              </p>
            </div>

            <div className="relative flex items-center py-0.5">
              <div className="border-border flex-1 border-t" />
              <span className="text-muted-foreground px-3 text-[11px]">
                {mode === "signup"
                  ? t.auth.orSignUpWithGmailDivider
                  : t.auth.orSignInWithEmailDivider}
              </span>
              <div className="border-border flex-1 border-t" />
            </div>
          </div>
        )}

        {!hideFormAfterSuccess && (
          <form action={formAction} className="space-y-3.5">
            {nextParam && <input type="hidden" name="next" value={nextParam} />}

            {mode === "signup" && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-display-name"
                  className="block text-xs font-medium text-foreground"
                >
                  {t.auth.fullNameLabel}
                </label>
                <Input
                  id="auth-display-name"
                  name="displayName"
                  type="text"
                  required
                  maxLength={80}
                  autoComplete="name"
                  placeholder={t.auth.fullNamePlaceholder}
                  dir="auto"
                />
              </div>
            )}

            {(mode === "login" || mode === "signup" || mode === "forgot") && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-email"
                  className="block text-xs font-medium text-foreground"
                >
                  {t.auth.emailLabel}
                </label>
                <Input
                  id="auth-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder={t.auth.emailPlaceholder}
                  aria-describedby={
                    mode === "signup" ? "auth-gmail-only-hint" : undefined
                  }
                  dir="ltr"
                />
                {mode === "signup" && (
                  <p
                    id="auth-gmail-only-hint"
                    className="text-muted-foreground text-[11px] leading-relaxed"
                  >
                    {t.auth.gmailOnlyHint}
                  </p>
                )}
              </div>
            )}

            {(mode === "login" || mode === "signup" || mode === "reset") && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-foreground"
                  >
                    {t.auth.passwordLabel}
                  </label>
                  {mode === "login" && (
                    <Link
                      href="/forgot-password"
                      className="text-muted-foreground hover:text-primary text-[11px] transition-colors"
                    >
                      {t.auth.forgotPasswordLink}
                    </Link>
                  )}
                </div>
                <Input
                  id="auth-password"
                  name="password"
                  type="password"
                  required
                  minLength={mode === "login" ? 1 : 8}
                  maxLength={128}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  placeholder={t.auth.passwordPlaceholder}
                  dir="ltr"
                />
              </div>
            )}

            {mode === "reset" && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-xs font-medium text-foreground"
                >
                  {t.auth.confirmPasswordLabel}
                </label>
                <Input
                  id="auth-confirm-password"
                  name="confirmPassword"
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  placeholder={t.auth.passwordPlaceholder}
                  dir="ltr"
                />
              </div>
            )}

            <Button
              type="submit"
              variant={showGooglePrimary ? "outline" : "default"}
              disabled={isBusy}
              className="h-9 w-full gap-2"
            >
              {isPending && <Loader2 className="size-4 animate-spin" />}
              <span>{submitLabel}</span>
            </Button>
          </form>
        )}

        <p className="text-muted-foreground text-center text-xs">
          {mode === "login" ? (
            <>
              {t.auth.noAccountPrompt}{" "}
              <Link
                href={
                  nextParam
                    ? `/signup?next=${encodeURIComponent(nextParam)}`
                    : "/signup"
                }
                className="text-primary font-medium hover:underline"
              >
                {t.profile.createAccount}
              </Link>
            </>
          ) : mode === "signup" ? (
            <>
              {t.auth.haveAccountPrompt}{" "}
              <Link
                href={
                  nextParam
                    ? `/login?next=${encodeURIComponent(nextParam)}`
                    : "/login"
                }
                className="text-primary font-medium hover:underline"
              >
                {t.profile.signIn}
              </Link>
            </>
          ) : (
            <>
              {t.auth.rememberPasswordPrompt}{" "}
              <Link
                href="/login"
                className="text-primary font-medium hover:underline"
              >
                {t.profile.signIn}
              </Link>
            </>
          )}
        </p>
      </div>

      <LegalFooterLinks />
    </div>
  );
}

function AuthCardFallback() {
  return (
    <div className="w-full max-w-sm space-y-6">
      <div className="bg-card border-border space-y-4 rounded-2xl border p-6">
        <Skeleton className="mx-auto size-11 rounded-2xl" />
        <Skeleton className="mx-auto h-5 w-44" />
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-9 w-full rounded-lg" />
        <Skeleton className="h-9 w-full rounded-lg" />
      </div>
    </div>
  );
}

export function AuthCard({ mode }: { readonly mode: AuthMode }) {
  return (
    <Suspense fallback={<AuthCardFallback />}>
      <AuthCardInner mode={mode} />
    </Suspense>
  );
}
