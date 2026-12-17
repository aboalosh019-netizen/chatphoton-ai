"use client";

import { ArrowLeft, FileText, Languages, Shield } from "lucide-react";
import Link from "next/link";

import { useLocale } from "@/components/providers/locale-provider";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { Button } from "@/components/ui/button";
import { LEGAL_COPY } from "@/config/legal";
import { cn } from "@/lib/utils";

export function LegalFooterLinks({
  className,
  onNavigate,
}: {
  readonly className?: string;
  readonly onNavigate?: () => void;
}) {
  const { locale } = useLocale();
  const copy = LEGAL_COPY[locale].boundary;

  return (
    <nav
      aria-label="Legal"
      className={cn(
        "text-muted-foreground flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px]",
        className,
      )}
    >
      <Link
        href="/privacy"
        onClick={onNavigate}
        className="hover:text-foreground transition-colors"
      >
        {copy.privacyLinkLabel}
      </Link>
      <span aria-hidden="true" className="opacity-40">
        ·
      </span>
      <Link
        href="/terms"
        onClick={onNavigate}
        className="hover:text-foreground transition-colors"
      >
        {copy.termsLinkLabel}
      </Link>
    </nav>
  );
}

export function LegalDocumentView({
  docType,
}: {
  readonly docType: "privacy" | "terms";
}) {
  const { locale, toggleLocale, t } = useLocale();
  const content = LEGAL_COPY[locale][docType];
  const boundaryCopy = LEGAL_COPY[locale].boundary;
  const Icon = docType === "privacy" ? Shield : FileText;

  return (
    <div className="bg-background text-foreground pt-safe pb-safe flex min-h-dvh flex-col">
      {/* Sticky header */}
      <header className="bg-background/95 border-border sticky top-0 z-20 border-b backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/" className="rounded-lg outline-none">
            <NexaLogo size="sm" />
          </Link>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={toggleLocale}
              className="h-8 gap-1.5 px-2.5 text-xs"
            >
              <Languages className="size-3.5" />
              <span>{t.switchLanguageLabel}</span>
            </Button>

            <Button asChild variant="outline" size="sm" className="h-8 text-xs">
              <Link href="/">
                <ArrowLeft className="size-3.5 rtl:rotate-180" />
                <span>{boundaryCopy.backToWorkspaceAction}</span>
              </Link>
            </Button>
          </div>
        </div>
      </header>

      {/* Main legal body */}
      <main id="main-content" tabIndex={-1} className="mx-auto outline-none w-full max-w-3xl flex-1 space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="bg-primary/15 text-primary flex size-8 items-center justify-center rounded-xl">
              <Icon className="size-4" />
            </span>
            <span className="text-muted-foreground font-mono text-xs">
              {content.effectiveDateLabel}
            </span>
          </div>

          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {content.title}
          </h1>
          <p className="text-muted-foreground text-xs leading-relaxed sm:text-sm">
            {content.subtitle}
          </p>

          {/* Switch between Privacy & Terms */}
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Link
              href="/privacy"
              className={cn(
                "rounded-lg border px-3 py-1 text-xs font-medium transition-colors",
                docType === "privacy"
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {boundaryCopy.privacyLinkLabel}
            </Link>
            <Link
              href="/terms"
              className={cn(
                "rounded-lg border px-3 py-1 text-xs font-medium transition-colors",
                docType === "terms"
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {boundaryCopy.termsLinkLabel}
            </Link>
            <Link
              href="/pricing"
              className="border-border bg-card text-muted-foreground hover:text-foreground rounded-lg border px-3 py-1 text-xs font-medium transition-colors"
            >
              {boundaryCopy.pricingLinkLabel}
            </Link>
          </div>
        </div>

        <div className="space-y-4">
          {content.sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              className="bg-card border-border space-y-2.5 rounded-2xl border p-5 shadow-subtle"
            >
              <h2 className="text-sm font-semibold text-foreground sm:text-base">
                {section.heading}
              </h2>
              {section.paragraphs.map((paragraph, idx) => (
                <p
                  key={idx}
                  className="text-muted-foreground text-xs leading-relaxed sm:text-sm"
                >
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
