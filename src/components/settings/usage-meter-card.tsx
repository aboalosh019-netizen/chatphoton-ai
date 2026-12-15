"use client";

import {
  ArrowUpRight,
  CheckCircle2,
  Crown,
  KeyRound,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  formatUtcResetTime,
  type AccountUsageSnapshot,
  type QuotaBucketSummary,
  type SubscriptionPlan,
} from "@/config/plans";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";

export function PlanBadge({
  plan,
  className,
}: {
  readonly plan: SubscriptionPlan;
  readonly className?: string;
}) {
  const { t } = useLocale();
  if (plan === "pro") {
    return (
      <span
        className={cn(
          "border-primary/40 bg-primary/15 text-primary inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase",
          className,
        )}
      >
        <Crown className="size-2.5" aria-hidden="true" />
        <span>{t.billing.planPro}</span>
      </span>
    );
  }

  return (
    <span
      className={cn(
        "border-border bg-muted text-muted-foreground inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium tracking-wide uppercase",
        className,
      )}
    >
      {t.billing.planFree}
    </span>
  );
}

function QuotaProgressBar({
  label,
  used,
  limit,
  accent = "primary",
}: {
  readonly label: string;
  readonly used: number;
  readonly limit: number;
  readonly accent?: "primary" | "blue";
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  const nearCap = pct >= 85;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-muted-foreground truncate">{label}</span>
        <span className="font-mono font-medium text-foreground">
          {used}/{limit}
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-label={label}
        className="bg-muted h-1.5 w-full overflow-hidden rounded-full"
      >
        <div
          style={{ width: `${pct}%` }}
          className={cn(
            "h-full rounded-full transition-[width] duration-200",
            nearCap
              ? "bg-warning"
              : accent === "blue"
                ? "bg-accent-blue"
                : "bg-primary",
          )}
        />
      </div>
    </div>
  );
}

function QuotaBucketMeter({
  label,
  bucket,
  accent,
  showCycle = false,
}: {
  readonly label: string;
  readonly bucket: QuotaBucketSummary;
  readonly accent: "primary" | "blue";
  readonly showCycle?: boolean;
}) {
  const { t } = useLocale();
  const reserved = bucket.reserved ?? 0;
  const cycleLimit = bucket.cycleLimit ?? 0;

  return (
    <div className="space-y-1.5">
      <QuotaProgressBar
        label={label}
        used={bucket.used + reserved}
        limit={bucket.limit}
        accent={accent}
      />
      {showCycle && cycleLimit > 0 && (
        <QuotaProgressBar
          label={t.billing.cycleUsageLabel}
          used={(bucket.cycleUsed ?? 0) + (bucket.cycleReserved ?? 0)}
          limit={cycleLimit}
          accent={accent}
        />
      )}
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-[10px]">
        <span>
          <span className="font-mono text-foreground">{bucket.remaining}</span>{" "}
          {t.billing.remainingLabel}
        </span>
        {reserved > 0 && (
          <span className="text-warning">
            · <span className="font-mono">{reserved}</span>{" "}
            {t.billing.reservedInFlight}
          </span>
        )}
      </p>
    </div>
  );
}

export function RedeemCodeForm({
  compact = false,
  onRedeemed,
}: {
  readonly compact?: boolean;
  readonly onRedeemed?: (usage?: AccountUsageSnapshot) => void;
}) {
  const { locale, t } = useLocale();
  const {
    userProfile,
    supabaseConfigured,
    applyAccountUsage,
    refreshAccountUsage,
  } = useNexaWorkspace();

  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    readonly ok: boolean;
    readonly message: string;
  } | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = code.trim();
    if (!trimmed || submitting) return;

    if (!supabaseConfigured || !userProfile.isAuthenticated) {
      setFeedback({ ok: false, message: t.billing.redeemSignInHint });
      return;
    }

    setSubmitting(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/billing/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed, locale }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        readonly ok?: boolean;
        readonly message?: string;
        readonly usage?: AccountUsageSnapshot;
      };

      if (!res.ok || !payload.ok) {
        const errMsg = payload.message ?? "Unable to redeem activation code.";
        setFeedback({ ok: false, message: errMsg });
        toast.error(errMsg);
        return;
      }

      if (payload.usage) {
        applyAccountUsage(payload.usage);
      } else {
        await refreshAccountUsage();
      }

      const okMsg = payload.message ?? "Pro plan activated!";
      setCode("");
      setFeedback({ ok: true, message: okMsg });
      toast.success(okMsg);
      onRedeemed?.(payload.usage);
    } catch {
      const fallback =
        locale === "ar"
          ? "حدث خطأ في الاتصال أثناء تفعيل الكود."
          : "Network error while redeeming code.";
      setFeedback({ ok: false, message: fallback });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div
        className={cn(
          "flex gap-2",
          compact ? "flex-col sm:flex-row" : "flex-col sm:flex-row",
        )}
      >
        <div className="relative flex-1">
          <KeyRound
            aria-hidden="true"
            className="text-muted-foreground pointer-events-none absolute top-1/2 start-3 size-3.5 -translate-y-1/2"
          />
          <Input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder={t.billing.redeemPlaceholder}
            maxLength={64}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            aria-label={t.billing.redeemHeading}
            className={cn(
              "ps-8 font-mono tracking-wider uppercase",
              compact ? "h-8 text-xs" : "h-9 text-xs sm:text-sm",
            )}
          />
        </div>

        <Button
          type="submit"
          size={compact ? "sm" : "default"}
          disabled={submitting || code.trim().length < 6}
          className={cn("shrink-0", compact ? "h-8 px-3 text-xs" : "h-9")}
        >
          <Sparkles className="size-3.5" />
          <span>
            {submitting ? t.billing.redeemingLabel : t.billing.redeemSubmit}
          </span>
        </Button>
      </div>

      {feedback && (
        <p
          role={feedback.ok ? "status" : "alert"}
          className={cn(
            "flex items-center gap-1.5 text-xs",
            feedback.ok ? "text-success" : "text-destructive",
          )}
        >
          {feedback.ok && <CheckCircle2 className="size-3.5 shrink-0" />}
          <span>{feedback.message}</span>
        </p>
      )}
    </form>
  );
}

export function SidebarUsageMeter({
  onNavigate,
}: {
  readonly onNavigate?: () => void;
}) {
  const { t } = useLocale();
  const { accountUsage } = useNexaWorkspace();
  const isPro = accountUsage.plan === "pro";

  return (
    <div className="bg-card/70 border-sidebar-border/90 hover:border-border shadow-subtle space-y-2 rounded-xl border p-2.5 transition-colors">
      <div className="flex items-center justify-between gap-2">
        <PlanBadge plan={accountUsage.plan} />

        <Link
          href="/pricing"
          onClick={onNavigate}
          className="text-accent-blue hover:text-primary inline-flex items-center gap-0.5 text-[11px] font-medium transition-colors"
        >
          <span>
            {isPro ? t.billing.managePlanCta : t.billing.upgradeToProCta}
          </span>
          <ArrowUpRight className="size-3 rtl:-scale-x-100" />
        </Link>
      </div>

      <QuotaBucketMeter
        label={t.billing.dailyFastUsage}
        bucket={accountUsage.fastModels}
        accent="blue"
      />

      {isPro && (
        <QuotaBucketMeter
          label={t.billing.dailyProUsage}
          bucket={accountUsage.proModels}
          accent="primary"
        />
      )}

      {accountUsage.isAdmin && (
        <div className="border-sidebar-border border-t pt-1.5">
          <Link
            href="/admin"
            onClick={onNavigate}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors"
          >
            <ShieldCheck className="text-primary size-3.5" />
            <span>{t.nav.admin}</span>
          </Link>
        </div>
      )}
    </div>
  );
}

export function SettingsUsageSummaryCard({
  onNavigate,
}: {
  readonly onNavigate?: () => void;
}) {
  const { locale, t } = useLocale();
  const { accountUsage } = useNexaWorkspace();
  const isPro = accountUsage.plan === "pro";

  const expiryText =
    isPro && accountUsage.proExpiresAt
      ? new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
        }).format(new Date(accountUsage.proExpiresAt))
      : null;

  return (
    <div className="bg-card border-border/90 shadow-subtle space-y-3.5 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-foreground">
            {t.billing.currentPlanLabel}
          </span>
          <PlanBadge plan={accountUsage.plan} />
        </div>

        <Button asChild size="sm" variant={isPro ? "outline" : "default"}>
          <Link href="/pricing" onClick={onNavigate}>
            <Sparkles className="size-3.5" />
            <span>
              {isPro ? t.billing.managePlanCta : t.billing.upgradeToProCta}
            </span>
          </Link>
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <QuotaBucketMeter
          label={t.billing.dailyFastUsage}
          bucket={accountUsage.fastModels}
          accent="blue"
          showCycle
        />
        {isPro && (
          <QuotaBucketMeter
            label={t.billing.dailyProUsage}
            bucket={accountUsage.proModels}
            accent="primary"
            showCycle
          />
        )}
      </div>

      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span>
          {t.billing.resetsAtLabel}:{" "}
          <strong className="font-mono text-foreground">
            {formatUtcResetTime(accountUsage.resetAt, locale)}
          </strong>
        </span>

        {isPro && (
          <span>
            {expiryText
              ? `${t.billing.proActiveUntil}: ${expiryText}`
              : t.billing.proUnlimitedExpiry}
          </span>
        )}
      </div>
    </div>
  );
}

export function ProUpgradeDialog() {
  const { locale, t } = useLocale();
  const {
    upgradePromptModel,
    closeUpgradePrompt,
    setSelectedModelId,
  } = useNexaWorkspace();

  return (
    <Dialog
      open={Boolean(upgradePromptModel)}
      onOpenChange={(open) => {
        if (!open) closeUpgradePrompt();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="mb-1 flex items-center gap-2">
            <PlanBadge plan="pro" />
            {upgradePromptModel && (
              <span className="text-muted-foreground font-mono text-xs">
                {upgradePromptModel.label}
              </span>
            )}
          </div>
          <DialogTitle>{t.billing.unlockModelTitle}</DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {upgradePromptModel
              ? `${upgradePromptModel.description[locale]} — ${t.billing.unlockModelDesc}`
              : t.billing.unlockModelDesc}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          <RedeemCodeForm
            compact
            onRedeemed={(usage) => {
              const targetId = upgradePromptModel?.id;
              closeUpgradePrompt();
              if (targetId && usage?.plan === "pro") {
                setSelectedModelId(targetId as Parameters<typeof setSelectedModelId>[0]);
              }
            }}
          />

          <div className="border-border flex items-center justify-between gap-2 border-t pt-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={closeUpgradePrompt}
            >
              {t.dialogs.cancel}
            </Button>

            <Button asChild variant="outline" size="sm">
              <Link href="/pricing" onClick={closeUpgradePrompt}>
                <span>{t.billing.viewPlansCta}</span>
                <ArrowUpRight className="size-3.5 rtl:-scale-x-100" />
              </Link>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
