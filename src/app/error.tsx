"use client";

import { AlertTriangle, ArrowLeft, Languages, RotateCcw } from "lucide-react";
import Link from "next/link";

import { useLocale } from "@/components/providers/locale-provider";
import { LegalFooterLinks } from "@/components/settings/legal-document-view";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { Button } from "@/components/ui/button";
import { LEGAL_COPY } from "@/config/legal";

export default function GlobalRouteError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  const { locale, toggleLocale, t } = useLocale();
  const copy = LEGAL_COPY[locale].boundary;

  return (
    <div className="bg-background text-foreground pt-safe pb-safe flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="rounded-lg outline-none">
            <NexaLogo size="sm" />
          </Link>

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

        <div
          role="alert"
          className="bg-card border-destructive/35 shadow-raised space-y-5 rounded-2xl border p-6 text-center"
        >
          <div className="bg-destructive/15 text-destructive mx-auto flex size-12 items-center justify-center rounded-2xl">
            <AlertTriangle className="size-6" />
          </div>

          <div className="space-y-1.5">
            <span className="border-destructive/35 bg-destructive/10 text-destructive inline-block rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium">
              {copy.errorBadge}
            </span>
            <h1 className="pt-1 text-xl font-semibold text-foreground">
              {copy.errorTitle}
            </h1>
            <p className="text-muted-foreground text-xs leading-relaxed sm:text-sm">
              {copy.errorDesc}
            </p>
            {error.digest && (
              <p className="text-muted-foreground pt-1 font-mono text-[10px]">
                Ref: {error.digest}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              onClick={reset}
              className="h-9 flex-1 gap-1.5"
            >
              <RotateCcw className="size-3.5" />
              <span>{copy.tryAgainAction}</span>
            </Button>

            <Button
              asChild
              variant="outline"
              className="h-9 flex-1 gap-1.5"
            >
              <Link href="/">
                <ArrowLeft className="size-3.5 rtl:rotate-180" />
                <span>{copy.backToWorkspaceAction}</span>
              </Link>
            </Button>
          </div>
        </div>

        <LegalFooterLinks />
      </div>
    </div>
  );
}
