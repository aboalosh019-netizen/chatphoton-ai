"use client";

import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Crown,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { ChatHeader } from "@/components/chat/chat-header";
import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ALLOWED_CODE_DURATIONS,
  type AllowedCodeDurationDays,
} from "@/lib/validation/billing";
import { cn } from "@/lib/utils";

interface AdminOverviewPayload {
  readonly generatedAt: string;
  readonly usageDate: string;
  readonly stats: {
    readonly totalUsers: number;
    readonly activeProUsers: number;
    readonly todayFastMessages: number;
    readonly todayProMessages: number;
    readonly todayTotalMessages: number;
    readonly activeRedeemCodes: number;
  };
  readonly recentProSubscribers: readonly {
    readonly id: string;
    readonly displayName: string | null;
    readonly proExpiresAt: string | null;
    readonly createdAt: string;
  }[];
}

interface AdminRedeemCodeItem {
  readonly id: string;
  readonly code: string;
  readonly duration_days: number;
  readonly max_uses: number;
  readonly uses_count: number;
  readonly is_active: boolean;
  readonly expires_at: string | null;
  readonly created_at: string;
  readonly note: string | null;
}

export function AdminForbiddenView() {
  const { t } = useLocale();

  return (
    <div className="flex h-dvh flex-1 flex-col overflow-hidden">
      <ChatHeader />

      <div className="flex flex-1 items-center justify-center p-6">
        <div className="bg-card border-destructive/35 max-w-md space-y-4 rounded-2xl border p-6 text-center shadow-raised">
          <div className="bg-destructive/15 text-destructive mx-auto flex size-12 items-center justify-center rounded-2xl">
            <ShieldAlert className="size-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-foreground">
              {t.admin.forbiddenTitle}
            </h1>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {t.admin.forbiddenDesc}
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/">
              <ArrowLeft className="size-3.5 rtl:rotate-180" />
              <span>{t.settings.backToChat}</span>
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function AdminDashboardClient({
  serviceRoleConfigured,
}: {
  readonly serviceRoleConfigured: boolean;
}) {
  const { locale, t } = useLocale();

  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [codes, setCodes] = useState<readonly AdminRedeemCodeItem[]>([]);
  const [newlyGeneratedCodes, setNewlyGeneratedCodes] = useState<
    readonly string[]
  >([]);
  const [loading, setLoading] = useState(serviceRoleConfigured);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [durationDays, setDurationDays] =
    useState<AllowedCodeDurationDays>(30);
  const [batchCount, setBatchCount] = useState(5);
  const [maxUses, setMaxUses] = useState(1);
  const [note, setNote] = useState("");
  const [generating, setGenerating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fetchAdminSnapshots = useCallback(async (signal?: AbortSignal) => {
    const [overviewRes, codesRes] = await Promise.all([
      fetch("/api/admin/overview", { cache: "no-store", signal }),
      fetch("/api/admin/codes", { cache: "no-store", signal }),
    ]);

    if (!overviewRes.ok) {
      const err = (await overviewRes.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new Error(err.message ?? `HTTP ${overviewRes.status}`);
    }

    const overviewData = (await overviewRes.json()) as AdminOverviewPayload;
    let codesList: readonly AdminRedeemCodeItem[] = [];
    if (codesRes.ok) {
      const codesData = (await codesRes.json()) as {
        codes?: readonly AdminRedeemCodeItem[];
      };
      codesList = codesData.codes ?? [];
    }

    return { overviewData, codesList };
  }, []);

  const loadAdminData = useCallback(async () => {
    if (!serviceRoleConfigured) return;
    setLoading(true);
    setErrorMessage(null);

    try {
      const { overviewData, codesList } = await fetchAdminSnapshots();
      setOverview(overviewData);
      setCodes(codesList);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to load admin console.",
      );
    } finally {
      setLoading(false);
    }
  }, [fetchAdminSnapshots, serviceRoleConfigured]);

  useEffect(() => {
    if (!serviceRoleConfigured) return;
    const controller = new AbortController();

    void fetchAdminSnapshots(controller.signal)
      .then(({ overviewData, codesList }) => {
        if (controller.signal.aborted) return;
        setOverview(overviewData);
        setCodes(codesList);
        setErrorMessage(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to load admin console.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [fetchAdminSnapshots, serviceRoleConfigured]);

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      toast.success(t.chat.copiedToast);
      setTimeout(() => setCopiedId((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      // Clipboard blocked in restricted browser contexts.
    }
  }

  async function handleGenerateCodes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (generating || !serviceRoleConfigured) return;

    setGenerating(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/admin/codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          count: Math.min(Math.max(batchCount, 1), 100),
          durationDays,
          maxUses: Math.min(Math.max(maxUses, 1), 10_000),
          ...(note.trim() ? { note: note.trim() } : {}),
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        codes?: readonly AdminRedeemCodeItem[];
        message?: string;
      };

      if (!res.ok || !payload.codes) {
        toast.error(payload.message ?? "Failed to generate codes.");
        return;
      }

      setCodes((prev) => [...payload.codes!, ...prev]);
      setNewlyGeneratedCodes(payload.codes.map((c) => c.code));
      setNote("");
      toast.success(t.admin.codesGeneratedToast);
      void loadAdminData();
    } catch {
      toast.error("Network error while generating codes.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleToggleCode(item: AdminRedeemCodeItem) {
    const nextActive = !item.is_active;
    try {
      const res = await fetch("/api/admin/codes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, isActive: nextActive }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        code?: AdminRedeemCodeItem;
        message?: string;
      };

      if (!res.ok || !payload.code) {
        toast.error(payload.message ?? "Failed to update code.");
        return;
      }

      setCodes((prev) =>
        prev.map((c) => (c.id === item.id ? payload.code! : c)),
      );
      toast.success(t.admin.codeUpdatedToast);
      void loadAdminData();
    } catch {
      toast.error("Network error while updating code.");
    }
  }

  return (
    <div className="flex h-dvh flex-1 flex-col overflow-hidden">
      <ChatHeader />

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-5xl space-y-6 pb-12">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h1 className="text-xl font-semibold text-foreground sm:text-2xl">
                {t.admin.title}
              </h1>
              <p className="text-muted-foreground text-xs sm:text-sm">
                {t.admin.subtitle}
              </p>
            </div>

            <div className="flex items-center gap-2">
              {serviceRoleConfigured && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading}
                  onClick={() => void loadAdminData()}
                >
                  <RefreshCw
                    className={cn("size-3.5", loading && "animate-spin")}
                  />
                  <span>{t.admin.refreshButton}</span>
                </Button>
              )}

              <Button asChild variant="outline" size="sm">
                <Link href="/">
                  <ArrowLeft className="size-3.5 rtl:rotate-180" />
                  <span>{t.settings.backToChat}</span>
                </Link>
              </Button>
            </div>
          </div>

          {!serviceRoleConfigured && (
            <div className="border-warning/40 bg-warning/10 flex items-start gap-3 rounded-2xl border p-4 text-xs">
              <AlertTriangle className="text-warning mt-0.5 size-4 shrink-0" />
              <div className="space-y-1">
                <p className="font-semibold text-foreground">
                  {t.admin.serviceRoleMissingTitle}
                </p>
                <p className="text-muted-foreground leading-relaxed">
                  {t.admin.serviceRoleMissingDesc}
                </p>
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="border-destructive/40 bg-destructive/10 rounded-xl border p-3.5 text-xs text-destructive">
              {errorMessage}
            </div>
          )}

          {/* KPI Overview Cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {(
              [
                {
                  label: t.admin.statTotalUsers,
                  value: overview?.stats.totalUsers ?? 0,
                  Icon: Users,
                  accent: "text-accent-blue",
                },
                {
                  label: t.admin.statActivePro,
                  value: overview?.stats.activeProUsers ?? 0,
                  Icon: Crown,
                  accent: "text-primary",
                },
                {
                  label: t.admin.statTodayMessages,
                  value: overview?.stats.todayTotalMessages ?? 0,
                  sub: overview
                    ? `${overview.stats.todayFastMessages} fast · ${overview.stats.todayProMessages} pro`
                    : undefined,
                  Icon: Activity,
                  accent: "text-success",
                },
                {
                  label: t.admin.statActiveCodes,
                  value: overview?.stats.activeRedeemCodes ?? 0,
                  Icon: KeyRound,
                  accent: "text-warning",
                },
              ] as const
            ).map((card) => (
              <div
                key={card.label}
                className="bg-card border-border rounded-2xl border p-4 shadow-subtle"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground text-xs font-medium">
                    {card.label}
                  </span>
                  <card.Icon className={cn("size-4 shrink-0", card.accent)} />
                </div>
                {loading && !overview ? (
                  <Skeleton className="mt-2.5 h-7 w-16" />
                ) : (
                  <p className="mt-2 font-mono text-2xl font-bold text-foreground">
                    {card.value}
                  </p>
                )}
                {"sub" in card && card.sub && (
                  <p className="text-muted-foreground mt-0.5 font-mono text-[10px]">
                    {card.sub}
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Code Generator Form */}
          <section className="bg-card border-border space-y-4 rounded-2xl border p-5 shadow-subtle">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-foreground">
                {t.admin.generatorTitle}
              </h2>
              <p className="text-muted-foreground text-xs">
                {t.admin.generatorSubtitle}
              </p>
            </div>

            <form onSubmit={handleGenerateCodes} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                {/* Duration preset buttons */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-foreground">
                    {t.admin.durationLabel}
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {ALLOWED_CODE_DURATIONS.map((days) => {
                      const active = durationDays === days;
                      return (
                        <button
                          key={days}
                          type="button"
                          onClick={() => setDurationDays(days)}
                          className={cn(
                            "border-border rounded-lg border px-2 py-1.5 font-mono text-xs font-medium transition-colors",
                            active
                              ? "border-primary bg-primary/15 text-primary"
                              : "bg-background hover:bg-muted text-muted-foreground",
                          )}
                        >
                          {days}d
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Batch count */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="admin-batch-count"
                    className="text-xs font-medium text-foreground"
                  >
                    {t.admin.batchCountLabel}
                  </label>
                  <Input
                    id="admin-batch-count"
                    type="number"
                    min={1}
                    max={100}
                    value={batchCount}
                    onChange={(e) =>
                      setBatchCount(Math.max(1, Number(e.target.value) || 1))
                    }
                    className="h-9 font-mono text-xs"
                  />
                </div>

                {/* Max uses */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="admin-max-uses"
                    className="text-xs font-medium text-foreground"
                  >
                    {t.admin.maxUsesLabel}
                  </label>
                  <Input
                    id="admin-max-uses"
                    type="number"
                    min={1}
                    max={10000}
                    value={maxUses}
                    onChange={(e) =>
                      setMaxUses(Math.max(1, Number(e.target.value) || 1))
                    }
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <label
                    htmlFor="admin-code-note"
                    className="text-xs font-medium text-foreground"
                  >
                    {t.admin.noteLabel}
                  </label>
                  <Input
                    id="admin-code-note"
                    type="text"
                    maxLength={280}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t.admin.notePlaceholder}
                    dir="auto"
                    className="h-9 text-xs"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={!serviceRoleConfigured || generating}
                  className="h-9 shrink-0"
                >
                  <Plus className="size-4" />
                  <span>
                    {generating
                      ? t.admin.generatingAction
                      : t.admin.generateAction}
                  </span>
                </Button>
              </div>
            </form>

            {newlyGeneratedCodes.length > 0 && (
              <div className="border-primary/35 bg-primary/8 space-y-2.5 rounded-xl border p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    {newlyGeneratedCodes.length} × ({durationDays}{" "}
                    {t.admin.durationDaysSuffix})
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void copyText(
                        newlyGeneratedCodes.join("\n"),
                        "batch-all",
                      )
                    }
                    className="h-7 text-xs"
                  >
                    {copiedId === "batch-all" ? (
                      <Check className="text-success size-3.5" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    <span>{t.admin.copyAllNewCodes}</span>
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1.5" dir="ltr">
                  {newlyGeneratedCodes.map((codeStr) => (
                    <button
                      key={codeStr}
                      type="button"
                      onClick={() => void copyText(codeStr, `new-${codeStr}`)}
                      className="bg-background border-border hover:border-primary inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs font-medium transition-colors"
                    >
                      <span>{codeStr}</span>
                      {copiedId === `new-${codeStr}` ? (
                        <Check className="text-success size-3" />
                      ) : (
                        <Copy className="text-muted-foreground size-3" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Issued Redeem Codes List */}
          <section className="bg-card border-border space-y-3 rounded-2xl border p-5 shadow-subtle">
            <h2 className="text-sm font-semibold text-foreground">
              {t.admin.codesListTitle}
            </h2>

            {codes.length === 0 ? (
              <p className="text-muted-foreground py-6 text-center text-xs">
                {t.admin.emptyCodesHint}
              </p>
            ) : (
              <div className="divide-border divide-y">
                {codes.map((item) => {
                  const exhausted = item.uses_count >= item.max_uses;
                  const statusLabel = !item.is_active
                    ? t.admin.codeStatusRevoked
                    : exhausted
                      ? t.admin.codeStatusExhausted
                      : t.admin.codeStatusActive;

                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <code
                            dir="ltr"
                            className="font-mono text-xs font-semibold text-foreground"
                          >
                            {item.code}
                          </code>

                          <span
                            className={cn(
                              "rounded-full border px-2 py-0.2 text-[10px] font-medium",
                              !item.is_active
                                ? "border-destructive/35 bg-destructive/10 text-destructive"
                                : exhausted
                                  ? "border-border bg-muted text-muted-foreground"
                                  : "border-success/35 bg-success/15 text-success",
                            )}
                          >
                            {statusLabel}
                          </span>

                          <span className="text-muted-foreground font-mono text-[11px]">
                            {item.duration_days} {t.admin.durationDaysSuffix} ·{" "}
                            {item.uses_count}/{item.max_uses}
                          </span>
                        </div>

                        {item.note && (
                          <p className="text-muted-foreground truncate text-[11px]">
                            {item.note}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void copyText(item.code, item.id)}
                          aria-label={t.admin.copyCodeAction}
                          className="h-7 px-2.5 text-xs"
                        >
                          {copiedId === item.id ? (
                            <Check className="text-success size-3.5" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                          <span>{t.admin.copyCodeAction}</span>
                        </Button>

                        <Button
                          type="button"
                          variant={item.is_active ? "ghost" : "outline"}
                          size="sm"
                          onClick={() => void handleToggleCode(item)}
                          className={cn(
                            "h-7 px-2.5 text-xs",
                            item.is_active &&
                              "text-destructive hover:text-destructive",
                          )}
                        >
                          {item.is_active
                            ? t.admin.revokeAction
                            : t.admin.reactivateAction}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Active Pro Subscribers */}
          <section className="bg-card border-border space-y-3 rounded-2xl border p-5 shadow-subtle">
            <h2 className="text-sm font-semibold text-foreground">
              {t.admin.subscribersTitle}
            </h2>

            {!overview || overview.recentProSubscribers.length === 0 ? (
              <p className="text-muted-foreground py-6 text-center text-xs">
                {t.admin.emptySubscribersHint}
              </p>
            ) : (
              <div className="divide-border divide-y">
                {overview.recentProSubscribers.map((sub) => {
                  const expLabel = sub.proExpiresAt
                    ? new Intl.DateTimeFormat(
                        locale === "ar" ? "ar" : "en-US",
                        {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                        },
                      ).format(new Date(sub.proExpiresAt))
                    : t.billing.proUnlimitedExpiry;

                  return (
                    <div
                      key={sub.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <Crown className="text-primary size-3.5 shrink-0" />
                        <span className="font-medium text-foreground">
                          {sub.displayName || sub.id.slice(0, 8)}
                        </span>
                      </div>
                      <span className="text-muted-foreground font-mono text-[11px]">
                        {t.billing.proActiveUntil}: {expLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
