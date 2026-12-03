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
import { Suspense, useActionState } from "react";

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

export type AuthMode = "login" | "signup" | "forgot" | "reset";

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
}: {
  readonly state: AuthActionState;
  readonly urlError: string | null;
}) {
  const { t, locale } = useLocale();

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

  if (state.status === "unconfigured" || urlError === "unconfigured") {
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
  const { t, locale, toggleLocale } = useLocale();
  const searchParams = useSearchParams();
  const nextParam = searchParams.get("next") ?? "";
  const urlError = searchParams.get("error");

  const [state, formAction, isPending] = useActionState(
    selectAction(mode),
    { status: "idle" as const },
  );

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

        <AuthStatusBanner state={state} urlError={urlError} />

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
                  placeholder={mode === "signup" ? "name@gmail.com" : t.auth.emailPlaceholder}
                  pattern={mode === "signup" ? "[a-zA-Z0-9]+(\\.[a-zA-Z0-9]+)*@[gG][mM][aA][iI][lL]\\.[cC][oO][mM]" : undefined}
                  title={
                    mode === "signup"
                      ? locale === "ar"
                        ? "التسجيل متاح ببريد @gmail.com فقط بدون علامة (+)"
                        : "Use a @gmail.com address without '+' aliases"
                      : undefined
                  }
                  dir="ltr"
                />
                {mode === "signup" && (
                  <p className="text-[11px] text-muted-foreground">
                    {locale === "ar"
                      ? "التسجيل متاح لحسابات @gmail.com فقط (بدون علامة +) ويشمل 3 رسائل مجانية لتجربة Pro."
                      : "Sign-up requires a @gmail.com address (no '+' aliases) and includes 3 free Pro trial messages."}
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
              disabled={isPending}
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
        <Skeleton className="h-9 w-full rounded-lg" />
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
