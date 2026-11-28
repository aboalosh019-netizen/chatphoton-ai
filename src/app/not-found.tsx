"use client";

import { ArrowLeft, Compass, Languages } from "lucide-react";
import Link from "next/link";

import { useLocale } from "@/components/providers/locale-provider";
import { LegalFooterLinks } from "@/components/settings/legal-document-view";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { Button } from "@/components/ui/button";
import { LEGAL_COPY } from "@/config/legal";

export default function NotFound() {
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

        <div className="bg-card border-border shadow-raised space-y-5 rounded-2xl border p-6 text-center">
          <div className="bg-accent-blue/15 text-accent-blue mx-auto flex size-12 items-center justify-center rounded-2xl">
            <Compass className="size-6" />
          </div>

          <div className="space-y-1.5">
            <span className="border-border bg-muted text-muted-foreground inline-block rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium">
              {copy.notFoundBadge}
            </span>
            <h1 className="pt-1 text-xl font-semibold text-foreground">
              {copy.notFoundTitle}
            </h1>
            <p className="text-muted-foreground text-xs leading-relaxed sm:text-sm">
              {copy.notFoundDesc}
            </p>
          </div>

          <Button asChild className="h-9 w-full gap-2">
            <Link href="/">
              <ArrowLeft className="size-4 rtl:rotate-180" />
              <span>{copy.backToWorkspaceAction}</span>
            </Link>
          </Button>
        </div>

        <LegalFooterLinks />
      </div>
    </div>
  );
}
