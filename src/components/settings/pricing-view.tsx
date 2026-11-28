"use client";

import {
  ArrowLeft,
  Check,
  Crown,
  Flame,
  KeyRound,
  Sparkles,
  Zap,
} from "lucide-react";
import Link from "next/link";

import { ChatHeader } from "@/components/chat/chat-header";
import { useLocale } from "@/components/providers/locale-provider";
import { LegalFooterLinks } from "@/components/settings/legal-document-view";
import {
  PlanBadge,
  RedeemCodeForm,
  SettingsUsageSummaryCard,
} from "@/components/settings/usage-meter-card";
import { Button } from "@/components/ui/button";
import { AI_MODELS } from "@/config/models";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";

export function PricingView() {
  const { locale, t } = useLocale();
  const { accountUsage } = useNexaWorkspace();
  const isPro = accountUsage.plan === "pro";

  return (
    <div className="flex h-dvh flex-1 flex-col overflow-hidden">
      <ChatHeader />

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-4xl space-y-8 pb-10">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-semibold text-foreground sm:text-2xl">
                  {t.billing.pricingTitle}
                </h1>
                <PlanBadge plan={accountUsage.plan} />
              </div>
              <p className="text-muted-foreground max-w-2xl text-xs leading-relaxed sm:text-sm">
                {t.billing.pricingSubtitle}
              </p>
            </div>

            <Button asChild variant="outline" size="sm">
              <Link href="/">
                <ArrowLeft className="size-3.5 rtl:rotate-180" />
                <span>{t.settings.backToChat}</span>
              </Link>
            </Button>
          </div>

          {/* Live Daily Quota Summary */}
          <SettingsUsageSummaryCard />

          {/* Free vs Pro Comparison Cards */}
          <div className="grid gap-5 md:grid-cols-2">
            {/* Free Card */}
            <section
              className={cn(
                "bg-card border-border flex flex-col justify-between rounded-2xl border p-6 shadow-subtle",
                !isPro && "border-accent-blue/45",
              )}
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Zap className="text-accent-blue size-4" />
                    <span>{t.billing.freeCardTitle}</span>
                  </span>
                  {!isPro && (
                    <span className="border-accent-blue/40 bg-accent-blue/15 text-accent-blue rounded-full border px-2.5 py-0.5 text-[10px] font-semibold">
                      {t.billing.activePlanBadge}
                    </span>
                  )}
                </div>

                <div>
                  <p className="text-2xl font-bold tracking-tight text-foreground">
                    {t.billing.freeCardPrice}
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                    {t.billing.freeCardSubtitle}
                  </p>
                </div>

                <ul className="border-border space-y-2.5 border-t pt-4">
                  {t.billing.freeFeatures.map((feat) => (
                    <li
                      key={feat}
                      className="flex items-start gap-2.5 text-xs text-foreground/90"
                    >
                      <Check className="text-accent-blue mt-0.5 size-3.5 shrink-0" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled
                  className="w-full"
                >
                  {isPro
                    ? t.billing.includedInFreeBadge
                    : t.billing.activePlanBadge}
                </Button>
              </div>
            </section>

            {/* Pro Card */}
            <section
              className={cn(
                "bg-card border-primary/50 shadow-raised relative flex flex-col justify-between rounded-2xl border p-6",
                isPro && "ring-primary/35 ring-1",
              )}
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Crown className="text-primary size-4" />
                    <span>{t.billing.proCardTitle}</span>
                  </span>

                  <span className="border-primary/40 bg-primary/15 text-primary rounded-full border px-2.5 py-0.5 text-[10px] font-semibold">
                    {isPro
                      ? t.billing.activePlanBadge
                      : t.billing.proPopularBadge}
                  </span>
                </div>

                <div>
                  <p className="text-2xl font-bold tracking-tight text-foreground">
                    {t.billing.proCardPrice}
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                    {t.billing.proCardSubtitle}
                  </p>
                </div>

                <ul className="border-border space-y-2.5 border-t pt-4">
                  {t.billing.proFeatures.map((feat) => (
                    <li
                      key={feat}
                      className="flex items-start gap-2.5 text-xs text-foreground/95"
                    >
                      <Sparkles className="text-primary mt-0.5 size-3.5 shrink-0" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 pt-2">
                <a
                  href="#redeem-activation-code"
                  className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg px-4 text-xs font-medium shadow-subtle transition-colors"
                >
                  <KeyRound className="size-3.5" />
                  <span>{t.billing.redeemHeading}</span>
                </a>
              </div>
            </section>
          </div>

          {/* Redeem Activation Code Section */}
          <section
            id="redeem-activation-code"
            className="bg-card border-border space-y-4 rounded-2xl border p-6 shadow-subtle"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <KeyRound className="text-primary size-4" />
                <h2 className="text-base font-semibold text-foreground">
                  {t.billing.redeemHeading}
                </h2>
              </div>
              <p className="text-muted-foreground text-xs leading-relaxed">
                {t.billing.redeemSubheading}
              </p>
            </div>

            <RedeemCodeForm />
          </section>

          {/* Model Catalog Tier Matrix */}
          <section className="bg-card border-border space-y-3 rounded-2xl border p-6">
            <h2 className="text-sm font-semibold text-foreground">
              {t.header.modelCapabilities}
            </h2>

            <div className="divide-border divide-y">
              {AI_MODELS.map((model) => (
                <div
                  key={model.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-foreground">
                        {model.label}
                      </span>
                      {model.uncensored && (
                        <span className="border-accent-blue/35 bg-accent-blue/15 text-accent-blue inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium">
                          <Flame className="size-2.5" />
                          <span>{t.header.uncensoredBadge}</span>
                        </span>
                      )}
                      <span className="text-muted-foreground font-mono text-[10px]">
                        {model.provider === "gemini"
                          ? t.header.providerGemini
                          : t.header.providerCloud}{" "}
                        · {model.contextWindowLabel}
                      </span>
                    </div>
                    <p className="text-muted-foreground text-[11px]">
                      {model.description[locale]}
                    </p>
                  </div>

                  <PlanBadge plan={model.tier} />
                </div>
              ))}
            </div>
          </section>

          <LegalFooterLinks className="pt-2" />
        </div>
      </div>
    </div>
  );
}
