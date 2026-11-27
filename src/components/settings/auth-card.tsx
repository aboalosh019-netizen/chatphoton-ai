"use client";

import { ArrowLeft, Info, Languages } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";

import { useLocale } from "@/components/providers/locale-provider";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function AuthCard({ mode }: { readonly mode: "login" | "signup" }) {
  const { t, toggleLocale } = useLocale();
  const [submittedNotice, setSubmittedNotice] = useState(false);

  const isSignUp = mode === "signup";

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmittedNotice(true);
  }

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
          <h1 className="text-lg font-semibold text-foreground">
            {isSignUp ? t.auth.signUpTitle : t.auth.signInTitle}
          </h1>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {isSignUp ? t.auth.signUpSubtitle : t.auth.signInSubtitle}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {isSignUp && (
            <div className="space-y-1.5">
              <label
                htmlFor="auth-name"
                className="block text-xs font-medium text-foreground"
              >
                {t.auth.fullNameLabel}
              </label>
              <Input
                id="auth-name"
                name="fullName"
                type="text"
                required
                autoComplete="name"
                placeholder={t.auth.fullNamePlaceholder}
                dir="auto"
              />
            </div>
          )}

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
              dir="ltr"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="auth-password"
              className="block text-xs font-medium text-foreground"
            >
              {t.auth.passwordLabel}
            </label>
            <Input
              id="auth-password"
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete={isSignUp ? "new-password" : "current-password"}
              placeholder={t.auth.passwordPlaceholder}
              dir="ltr"
            />
          </div>

          <Button type="submit" className="h-9 w-full">
            {t.auth.continueButton}
          </Button>
        </form>

        {submittedNotice && (
          <div
            role="status"
            className="border-accent-blue/35 bg-muted/50 flex items-start gap-2.5 rounded-xl border p-3 text-xs"
          >
            <Info className="text-accent-blue mt-0.5 size-4 shrink-0" />
            <p className="text-muted-foreground leading-relaxed">
              {t.auth.phase3AuthNotice}
            </p>
          </div>
        )}

        <p className="text-muted-foreground text-center text-xs">
          {isSignUp ? t.auth.haveAccountPrompt : t.auth.noAccountPrompt}{" "}
          <Link
            href={isSignUp ? "/login" : "/signup"}
            className="text-primary font-medium hover:underline"
          >
            {isSignUp ? t.profile.signIn : t.profile.createAccount}
          </Link>
        </p>
      </div>
    </div>
  );
}
