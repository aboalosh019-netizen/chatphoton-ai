"use client";

import { AlertCircle, CheckCircle2, ExternalLink, Loader2, Unplug } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";

import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  TELEGRAM_INSTRUCTIONS_MAX_CHARS,
  TELEGRAM_MAX_REPLIES_PER_ACCOUNT_24H,
  TELEGRAM_MAX_REPLIES_PER_CHAT_24H,
  TELEGRAM_MESSAGE_RETENTION_DAYS,
  TELEGRAM_OWNER_PAUSE_MINUTES,
  type TelegramAutoReplySettings as TelegramSettings,
  type TelegramStatusDto,
  type TelegramTone,
} from "@/config/telegram";

const ENDPOINT = "/api/connectors/telegram";

type LoadState =
  | { readonly phase: "loading" | "unavailable" | "error" }
  | { readonly phase: "ready"; readonly status: TelegramStatusDto };

async function requestJson<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T | null }> {
  try {
    const response = await fetch(path, { cache: "no-store", ...init });
    return {
      status: response.status,
      data: response.ok ? ((await response.json()) as T) : null,
    };
  } catch {
    return { status: 0, data: null };
  }
}

async function fetchStatus(): Promise<LoadState> {
  const { status, data } = await requestJson<TelegramStatusDto>(ENDPOINT);
  if (data) return { phase: "ready", status: data };
  return { phase: status === 503 ? "unavailable" : "error" };
}

export function TelegramAutoReplySettings({
  onNavigate,
}: {
  readonly onNavigate?: () => void;
}) {
  const { t } = useLocale();
  const c = t.telegram;
  const [state, setState] = useState<LoadState>({ phase: "loading" });

  const refresh = useCallback(async () => {
    const next = await fetchStatus();
    // A failed background refresh must not replace a form that is in use.
    setState((current) =>
      current.phase === "ready" && next.phase !== "ready" ? current : next,
    );
  }, []);

  const status = state.phase === "ready" ? state.status : null;
  const setupPending = !status?.linkedName || !status.botConnected || !status.canReply;

  useEffect(() => {
    let active = true;
    void fetchStatus().then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, []);

  // Setup continues inside Telegram, so check again when the user comes back.
  useEffect(() => {
    if (!setupPending) return;
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [setupPending, refresh]);

  return (
    <div className="space-y-5">
      <div className="space-y-0.5">
        <p className="text-foreground text-sm font-medium">{c.title}</p>
        <p className="text-muted-foreground text-xs">{c.description}</p>
      </div>

      {state.phase === "loading" ? (
        <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          {c.loading}
        </p>
      ) : null}
      {state.phase === "unavailable" ? (
        <p role="status" className="text-muted-foreground text-xs">
          {c.unavailable}
        </p>
      ) : null}
      {state.phase === "error" ? (
        <div role="alert" className="text-destructive flex items-center gap-2 text-xs">
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{c.loadError}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
            {c.retry}
          </Button>
        </div>
      ) : null}

      {status && !status.isPro ? (
        <div className="border-border flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center">
          <p className="text-foreground text-sm">{c.proRequired}</p>
          <Button asChild size="sm" className="shrink-0">
            <Link href="/pricing" onClick={onNavigate}>
              {c.upgrade}
            </Link>
          </Button>
        </div>
      ) : null}

      {status?.isPro && !status.linkedName ? <LinkStep onRefresh={refresh} /> : null}

      {status?.linkedName ? (
        <>
          <ConnectionState status={status} onRefresh={refresh} />
          {status.isPro ? (
            <SettingsForm
              // Remount with fresh values after linking a different account.
              key={status.linkedName}
              initial={status.settings}
              onSaved={(next) => setState({ phase: "ready", status: next })}
            />
          ) : null}
          <DisconnectRow
            onDisconnected={() => {
              setState({ phase: "loading" });
              void fetchStatus().then(setState);
            }}
          />
        </>
      ) : null}
    </div>
  );
}

function LinkStep({ onRefresh }: { readonly onRefresh: () => Promise<void> }) {
  const { t } = useLocale();
  const c = t.telegram;
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function createLink() {
    setBusy(true);
    const { data } = await requestJson<{ url: string }>(`${ENDPOINT}/link`, { method: "POST" });
    setBusy(false);
    if (data) setUrl(data.url);
    else toast.error(c.actionError);
  }

  return (
    <div className="border-border space-y-3 rounded-xl border p-4">
      <p className="text-foreground text-sm">{url ? c.linkOpened : c.linkHint}</p>
      <div className="flex flex-wrap gap-2">
        {url ? (
          <>
            {/* A real link: opening a window after `await` is blocked on mobile. */}
            <Button asChild size="sm">
              <a href={url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span>{c.openTelegram}</span>
              </a>
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void onRefresh()}>
              {c.refresh}
            </Button>
          </>
        ) : (
          <Button type="button" size="sm" disabled={busy} onClick={() => void createLink()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>{c.linkButton}</span>
          </Button>
        )}
      </div>
    </div>
  );
}

function ConnectionState({
  status,
  onRefresh,
}: {
  readonly status: TelegramStatusDto;
  readonly onRefresh: () => Promise<void>;
}) {
  const { t } = useLocale();
  const c = t.telegram;
  const ready = status.botConnected && status.canReply;

  return (
    <div className="border-border space-y-2 rounded-xl border p-4">
      <p className="text-foreground text-sm font-medium break-words">
        {c.linkedAs.replace("{name}", status.linkedName ?? "")}
      </p>
      {ready ? (
        <p className="text-success flex items-center gap-1 text-xs font-medium">
          <CheckCircle2 className="size-3.5" aria-hidden="true" />
          {c.connected}
        </p>
      ) : (
        <>
          {status.botConnected ? (
            <p className="text-destructive text-xs">{c.cannotReply}</p>
          ) : (
            <>
              <p className="text-foreground text-xs font-medium">{c.connectTitle}</p>
              <ol className="text-muted-foreground list-decimal space-y-1 ps-5 text-xs">
                <li>{c.connectStep1}</li>
                <li>{c.connectStep2.replace("{bot}", status.botUsername)}</li>
                <li>{c.connectStep3}</li>
              </ol>
              <p className="text-muted-foreground text-xs">{c.connectWaiting}</p>
            </>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => void onRefresh()}>
            {c.refresh}
          </Button>
        </>
      )}
    </div>
  );
}

function SettingsForm({
  initial,
  onSaved,
}: {
  readonly initial: TelegramSettings;
  readonly onSaved: (status: TelegramStatusDto) => void;
}) {
  const { t } = useLocale();
  const c = t.telegram;
  const id = useId();
  const [draft, setDraft] = useState<TelegramSettings>(initial);
  const [busy, setBusy] = useState(false);

  const tones: Record<TelegramTone, string> = {
    friendly: c.toneFriendly,
    professional: c.toneProfessional,
    brief: c.toneBrief,
  };
  const dirty =
    draft.tone !== initial.tone ||
    draft.instructions.trim() !== initial.instructions ||
    draft.showNotice !== initial.showNotice;

  async function save(patch: Partial<TelegramSettings>) {
    setBusy(true);
    const { data } = await requestJson<TelegramStatusDto>(ENDPOINT, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    setBusy(false);
    if (data) {
      onSaved(data);
      toast.success(c.saved);
    } else {
      toast.error(c.actionError);
    }
    return data !== null;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <label htmlFor={`${id}-enabled`} className="text-foreground text-sm font-medium">
            {c.enabledLabel}
          </label>
          <p className="text-muted-foreground text-xs">{c.enabledHint}</p>
        </div>
        {/* Saved right away, so switching off never waits for the Save button. */}
        <Switch
          id={`${id}-enabled`}
          checked={initial.enabled}
          disabled={busy}
          onCheckedChange={(enabled) => void save({ enabled })}
        />
      </div>

      <div className="border-border flex flex-col justify-between gap-3 border-t pt-4 sm:flex-row sm:items-center">
        <span id={`${id}-tone`} className="text-foreground text-sm font-medium">
          {c.toneLabel}
        </span>
        <Select
          value={draft.tone}
          onValueChange={(tone) => setDraft({ ...draft, tone: tone as TelegramTone })}
        >
          <SelectTrigger className="w-full sm:w-56" aria-labelledby={`${id}-tone`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {Object.entries(tones).map(([tone, label]) => (
              <SelectItem key={tone} value={tone}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="border-border space-y-2 border-t pt-4">
        <label htmlFor={`${id}-instructions`} className="text-foreground text-sm font-medium">
          {c.instructionsLabel}
        </label>
        <p id={`${id}-instructions-hint`} className="text-muted-foreground text-xs">
          {c.instructionsHint}
        </p>
        <Textarea
          id={`${id}-instructions`}
          aria-describedby={`${id}-instructions-hint`}
          value={draft.instructions}
          onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
          placeholder={c.instructionsPlaceholder}
          maxLength={TELEGRAM_INSTRUCTIONS_MAX_CHARS}
          rows={4}
          dir="auto"
        />
      </div>

      <div className="border-border flex items-center justify-between gap-4 border-t pt-4">
        <div className="space-y-0.5">
          <label htmlFor={`${id}-notice`} className="text-foreground text-sm font-medium">
            {c.noticeLabel}
          </label>
          <p className="text-muted-foreground text-xs">{c.noticeHint}</p>
        </div>
        <Switch
          id={`${id}-notice`}
          checked={draft.showNotice}
          onCheckedChange={(showNotice) => setDraft({ ...draft, showNotice })}
        />
      </div>

      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!dirty || busy}
          onClick={() =>
            void save({
              tone: draft.tone,
              instructions: draft.instructions,
              showNotice: draft.showNotice,
            })
          }
        >
          {busy ? c.saving : c.save}
        </Button>
      </div>

      <p className="text-muted-foreground text-xs">
        {c.rulesHint
          .replace("{perChat}", String(TELEGRAM_MAX_REPLIES_PER_CHAT_24H))
          .replace("{perAccount}", String(TELEGRAM_MAX_REPLIES_PER_ACCOUNT_24H))
          .replace("{pause}", String(TELEGRAM_OWNER_PAUSE_MINUTES))
          .replace("{days}", String(TELEGRAM_MESSAGE_RETENTION_DAYS))}
      </p>
    </div>
  );
}

function DisconnectRow({ onDisconnected }: { readonly onDisconnected: () => void }) {
  const { t } = useLocale();
  const c = t.telegram;
  const [busy, setBusy] = useState(false);

  async function disconnect() {
    setBusy(true);
    const { data } = await requestJson<{ ok: true }>(ENDPOINT, { method: "DELETE" });
    setBusy(false);
    if (data) {
      toast.success(c.disconnected);
      onDisconnected();
    } else {
      toast.error(c.actionError);
    }
  }

  return (
    <div className="border-border flex flex-col justify-between gap-3 border-t pt-4 sm:flex-row sm:items-center">
      <p className="text-muted-foreground text-xs">{c.disconnectHint}</p>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        disabled={busy}
        onClick={() => void disconnect()}
        className="shrink-0"
      >
        <Unplug className="size-3.5" aria-hidden="true" />
        <span>{c.disconnect}</span>
      </Button>
    </div>
  );
}
