"use client";

import {
  ArrowLeft,
  Check,
  Clock,
  Crown,
  ExternalLink,
  Flame,
  KeyRound,
  MessageCircle,
  Send,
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

const WHATSAPP_NUMBER = "9647770873663";
const WHATSAPP_HANDLE = "c_e4";
const TIKTOK_HANDLE = "chatphoton";
const TELEGRAM_HANDLE = "py2_7";

export function PricingView() {
  const { locale, t } = useLocale();
  const { accountUsage, userProfile } = useNexaWorkspace();
  const isPro = accountUsage.plan === "pro";

  const userEmail =
    userProfile.isAuthenticated && userProfile.email
      ? userProfile.email
      : null;

  const whatsappText =
    locale === "ar"
      ? `مرحباً، أريد شراء كود تفعيل باقة Pro في ChatPhoton AI.${userEmail ? `\nإيميل حسابي: ${userEmail}` : ""}`
      : `Hello, I would like to purchase a ChatPhoton AI Pro activation code.${userEmail ? `\nMy account email: ${userEmail}` : ""}`;

  const whatsappUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(whatsappText)}`;
  const tiktokUrl = `https://www.tiktok.com/@${TIKTOK_HANDLE}`;
  const telegramUrl = `https://t.me/${TELEGRAM_HANDLE}`;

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
                  <li className="flex items-start gap-2.5 text-xs font-medium text-primary">
                    <Clock className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      {locale === "ar"
                        ? "تشمل تجربة مجانية لمرة واحدة لمدة 7 ساعات (15 رسالة على النماذج السريعة فقط · حتى 2,000 حرف)"
                        : "Includes a one-time 7-hour Free Trial (15 Fast-model messages only · up to 2,000 chars)"}
                    </span>
                  </li>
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
                  <div className="flex flex-wrap items-baseline gap-2">
                    <p className="text-2xl font-bold tracking-tight text-foreground">
                      {t.billing.proCardPrice}
                    </p>
                    <span className="text-muted-foreground text-xs font-medium">
                      {locale === "ar" ? "/ شهرياً (30 يوماً)" : "/ month (30 days)"}
                    </span>
                  </div>
                  <div className="border-primary/30 bg-primary/10 text-primary mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold">
                    <Sparkles className="size-3 shrink-0" />
                    <span>
                      {locale === "ar"
                        ? "عرض 3 أشهر: 25,000 د.ع / $19.99 (3 دورات شهرية متجددة · 90 يوماً)"
                        : "3-Month Pass: 25,000 IQD / $19.99 (3 renewing monthly cycles · 90 days)"}
                    </span>
                  </div>
                  <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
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

              <div className="mt-6 space-y-2 pt-2">
                <a
                  href="#get-activation-code"
                  className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg px-4 text-xs font-medium shadow-subtle transition-colors"
                >
                  <MessageCircle className="size-3.5" />
                  <span>
                    {locale === "ar"
                      ? "اشترك واحصل على كود التفعيل"
                      : "Subscribe & Get Activation Code"}
                  </span>
                </a>
                <a
                  href="#redeem-activation-code"
                  className="border-border bg-muted/40 hover:bg-muted text-foreground inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border px-3 text-[11px] font-medium transition-colors"
                >
                  <KeyRound className="size-3" />
                  <span>
                    {locale === "ar"
                      ? "لديك كود تفعيل بالفعل؟ فعّله الآن"
                      : "Already have a code? Redeem now"}
                  </span>
                </a>
              </div>
            </section>
          </div>

          {/* Buy Activation Code via Direct Contact */}
          <section
            id="get-activation-code"
            className="bg-card border-primary/30 space-y-4 rounded-2xl border p-6 shadow-subtle"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <MessageCircle className="text-primary size-4" />
                <h2 className="text-base font-semibold text-foreground">
                  {locale === "ar"
                    ? "شراء كود تفعيل باقة Pro"
                    : "Purchase a Pro Activation Code"}
                </h2>
              </div>
              <p className="text-muted-foreground text-xs leading-relaxed">
                {locale === "ar"
                  ? "تواصل معنا مباشرة لإتمام الاشتراك واستلام كود التفعيل الفوري، ثم أدخله في الخانة بالأسفل لتفعيل باقة Pro على حسابك فوراً."
                  : "Contact us directly to complete your subscription and receive an instant activation code, then enter it below to unlock Pro immediately."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-muted-foreground font-medium">
                {locale === "ar" ? "طرق الدفع المتاحة:" : "Accepted payments:"}
              </span>
              {(locale === "ar"
                ? ["زين كاش ZainCash", "ماستر كارد / كي كارد", "رصيد آسياسيل"]
                : ["ZainCash", "MasterCard / QiCard", "Asiacell Balance"]
              ).map((method) => (
                <span
                  key={method}
                  className="border-border bg-muted/50 text-foreground rounded-md border px-2 py-0.5 font-medium"
                >
                  {method}
                </span>
              ))}
            </div>

            <div className="space-y-2.5">
              {/* Primary WhatsApp CTA */}
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white shadow-subtle transition-colors hover:bg-emerald-500 sm:text-sm"
              >
                <MessageCircle className="size-4 shrink-0" />
                <span>
                  {locale === "ar"
                    ? "تواصل عبر واتساب (الأسرع)"
                    : "Order via WhatsApp (Fastest)"}
                </span>
                <span
                  dir="ltr"
                  className="rounded-md bg-white/15 px-1.5 py-0.5 font-mono text-[11px] font-medium"
                >
                  @{WHATSAPP_HANDLE}
                </span>
                <ExternalLink className="size-3.5 shrink-0 opacity-85" />
              </a>

              {/* Secondary TikTok & Telegram Buttons */}
              <div className="grid gap-2.5 sm:grid-cols-2">
                <a
                  href={tiktokUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="border-border bg-muted/40 hover:bg-muted text-foreground inline-flex h-10 items-center justify-between gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors"
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    <Sparkles className="text-primary size-3.5 shrink-0" />
                    <span className="truncate">
                      {locale === "ar" ? "تيك توك" : "TikTok"}
                    </span>
                    <span
                      dir="ltr"
                      className="text-muted-foreground font-mono text-[11px]"
                    >
                      @{TIKTOK_HANDLE}
                    </span>
                  </span>
                  <ExternalLink className="text-muted-foreground size-3.5 shrink-0" />
                </a>

                <a
                  href={telegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="border-border bg-muted/40 hover:bg-muted text-foreground inline-flex h-10 items-center justify-between gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors"
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <Send className="text-accent-blue size-3.5 shrink-0" />
                    <span className="truncate">
                      {locale === "ar" ? "تيليغرام" : "Telegram"}
                    </span>
                    <span
                      dir="ltr"
                      className="text-muted-foreground font-mono text-[11px]"
                    >
                      @{TELEGRAM_HANDLE}
                    </span>
                    <span className="text-muted-foreground hidden text-[10px] sm:inline">
                      {locale === "ar" ? "(يحتاج بروكسي)" : "(proxy)"}
                    </span>
                  </span>
                  <ExternalLink className="text-muted-foreground size-3.5 shrink-0" />
                </a>
              </div>
            </div>

            {userEmail && (
              <p className="text-muted-foreground text-[11px]">
                {locale === "ar"
                  ? "إيميل حسابك الذي سيُرسل تلقائياً: "
                  : "Your account email (pre-filled on WhatsApp): "}
                <span
                  dir="ltr"
                  className="font-mono font-medium text-foreground"
                >
                  {userEmail}
                </span>
              </p>
            )}
          </section>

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
