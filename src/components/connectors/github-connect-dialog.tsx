"use client";

import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  Plug,
} from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type MouseEvent } from "react";

import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import {
  connectGitHub,
  disconnectGitHub,
  refreshConnectionStatus,
  useGitHubConnection,
} from "./connection-store";
import { describeConnectorFailure } from "./error-messages";
import { buildGitHubOAuthStartHref } from "./github-api";
import { GitHubAvatar } from "./github-avatar";
import { currentReturnToPath } from "./oauth-callback";

interface GitHubConnectDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/**
 * Accessible GitHub connect/disconnect dialog. When the server reports
 * `oauthAvailable`, a primary one-click "Connect with GitHub" link starts the
 * OAuth flow and the manual token form moves into a collapsible section;
 * otherwise only the manual form is shown. The Fine-grained PAT lives only
 * in the body component's local state until submitted, then is cleared
 * immediately; it is never persisted, logged, or rendered back. The body is
 * unmounted whenever the dialog closes, which discards any typed token.
 */
export function GitHubConnectDialog({ open, onOpenChange }: GitHubConnectDialogProps) {
  const { t, dir } = useLocale();
  const c = t.connectors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={dir} className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plug className="size-4" aria-hidden="true" />
            {c.dialogTitle}
          </DialogTitle>
          <DialogDescription>{c.dialogDescription}</DialogDescription>
        </DialogHeader>
        <ConnectDialogBody />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {c.closeButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConnectDialogBody() {
  const { t } = useLocale();
  const c = t.connectors;
  const conn = useGitHubConnection({ autoLoad: false });
  const [token, setToken] = useState("");
  const [reveal, setReveal] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [oauthHref] = useState(() => buildGitHubOAuthStartHref(currentReturnToPath()));
  const tokenId = useId();
  const noteId = useId();
  const manualId = useId();
  const oauthHintId = useId();

  useEffect(() => {
    void refreshConnectionStatus();
  }, []);

  // Back-navigation from GitHub can restore this page from the bfcache with
  // the "redirecting" state still set; re-enable the OAuth link in that case.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setRedirecting(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const connected = conn.status?.connected === true;
  const loading = conn.phase === "loading" || conn.phase === "idle";
  const busy = conn.busy !== null;
  const login = conn.status?.accountLogin ?? "";
  const oauthAvailable = conn.status?.oauthAvailable === true;

  async function handleConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitted = token.trim();
    if (!submitted || busy) return;
    // Clear before awaiting: the secret must not outlive the submit.
    setToken("");
    setReveal(false);
    setNotice(null);
    const failure = await connectGitHub(submitted);
    if (!failure) setNotice(c.connectSuccess);
  }

  async function handleDisconnect() {
    if (busy) return;
    setNotice(null);
    const failure = await disconnectGitHub();
    if (!failure) setNotice(c.disconnectSuccess);
  }

  function handleOAuthClick(event: MouseEvent<HTMLAnchorElement>) {
    if (redirecting || busy) {
      event.preventDefault();
      return;
    }
    setNotice(null);
    setRedirecting(true);
  }

  const errorText = conn.error ? describeConnectorFailure(conn.error, c) : null;

  const tokenForm = (
    <form onSubmit={handleConnect} className="flex flex-col gap-2" noValidate>
      <label htmlFor={tokenId} className="text-xs font-medium">
        {c.tokenLabel}
      </label>
      {/* `dir` sits on the wrapper so the field's end padding and the reveal button share a side in RTL. */}
      <div dir="ltr" className="relative">
        <Input
          id={tokenId}
          dir="ltr"
          name="github-token"
          type={reveal ? "text" : "password"}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={c.tokenPlaceholder}
          aria-describedby={noteId}
          disabled={busy || conn.unavailable}
          className="pe-10 font-mono"
        />
        <button
          type="button"
          onClick={() => setReveal((v) => !v)}
          aria-label={reveal ? c.hideToken : c.showToken}
          aria-pressed={reveal}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring absolute inset-y-0 end-1 my-auto flex size-8 items-center justify-center rounded-md outline-none focus-visible:ring-2"
        >
          {reveal ? (
            <EyeOff className="size-4" aria-hidden="true" />
          ) : (
            <Eye className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>
      <p id={noteId} className="text-muted-foreground text-[11px]">
        {c.tokenPrivacyNote}
      </p>
      <Button
        type="submit"
        variant={oauthAvailable ? "outline" : "default"}
        disabled={busy || conn.unavailable || token.trim().length === 0}
        className="mt-1 h-10 sm:h-8"
      >
        {conn.busy === "connect" ? (
          <>
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {c.connecting}
          </>
        ) : (
          c.connectButton
        )}
      </Button>
    </form>
  );

  const setupGuide = (
    <section
      aria-labelledby={`${tokenId}-guide`}
      className={cn("rounded-lg", oauthAvailable ? "bg-muted/40 p-2.5" : "border-border border p-3")}
    >
      <h3 id={`${tokenId}-guide`} className="text-xs font-semibold">
        {c.setupTitle}
      </h3>
      <ol className="text-muted-foreground mt-1.5 list-decimal space-y-1 ps-5 text-[11px]">
        <li>{c.setupStep1}</li>
        <li>{c.setupStep2}</li>
        <li>{c.setupStep3}</li>
      </ol>
      <h4 className="mt-2 text-[11px] font-semibold">{c.permissionsTitle}</h4>
      <ul className="mt-1 space-y-0.5 text-[11px]">
        <li dir="auto">{c.permContents}</li>
        <li dir="auto">{c.permPulls}</li>
        <li dir="auto">{c.permMetadata}</li>
      </ul>
      <p className="text-muted-foreground mt-2 text-[11px]">{c.permissionNote}</p>
    </section>
  );

  return (
        <div className="flex flex-col gap-4" aria-busy={loading || busy}>
          {loading ? (
            <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {c.statusChecking}
            </p>
          ) : connected ? (
            <div
              className="border-border bg-muted/40 flex items-center gap-3 rounded-lg border p-3"
              data-testid="github-connected"
            >
              <GitHubAvatar
                login={login}
                url={conn.status?.avatarUrl ?? null}
                alt={c.avatarAlt.replace("{login}", login)}
              />
              <div className="min-w-0 flex-1">
                <p className="text-success flex items-center gap-1 text-xs font-medium">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  {c.statusConnected}
                </p>
                <p dir="ltr" className="truncate text-sm font-semibold text-start">
                  {c.connectedAs.replace("{login}", login)}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDisconnect}
                disabled={busy}
              >
                {conn.busy === "disconnect" ? c.disconnecting : c.disconnectButton}
              </Button>
            </div>
          ) : oauthAvailable ? (
            <div className="flex flex-col gap-3" data-testid="github-oauth-panel">
              <p className="text-muted-foreground text-xs" data-testid="github-disconnected">
                {c.statusDisconnected}
              </p>
              <Button asChild className="h-11 w-full gap-2 text-sm sm:h-10">
                <a
                  href={oauthHref}
                  onClick={handleOAuthClick}
                  aria-describedby={oauthHintId}
                  aria-disabled={redirecting || busy || undefined}
                  data-testid="github-oauth-connect"
                >
                  {redirecting ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <GitHubMark className="size-4" />
                  )}
                  <span>{redirecting ? c.oauthRedirecting : c.oauthConnectButton}</span>
                </a>
              </Button>
              <p id={oauthHintId} className="text-muted-foreground text-center text-[11px]">
                {c.oauthHint}
              </p>
              <div className="border-border rounded-lg border">
                <button
                  type="button"
                  onClick={() => setManualOpen((v) => !v)}
                  aria-expanded={manualOpen}
                  aria-controls={manualId}
                  className="hover:bg-muted/50 focus-visible:ring-ring flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-start text-xs font-medium outline-none focus-visible:ring-2 sm:min-h-9"
                >
                  <span>{c.manualToggle}</span>
                  <ChevronDown
                    className={cn(
                      "text-muted-foreground size-4 shrink-0 transition-transform",
                      manualOpen && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </button>
                {manualOpen ? (
                  <div
                    id={manualId}
                    className="border-border flex flex-col gap-3 border-t p-3"
                    data-testid="github-manual-section"
                  >
                    {tokenForm}
                    {setupGuide}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-muted-foreground text-xs" data-testid="github-disconnected">
                {c.statusDisconnected}
              </p>
              {tokenForm}
            </div>
          )}

          {errorText ? (
            <div
              role="alert"
              className="border-destructive/30 bg-destructive/5 text-destructive flex items-start gap-2 rounded-lg border p-2.5 text-xs"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span className="flex-1">{errorText}</span>
              {conn.phase === "error" && !conn.unavailable ? (
                <button
                  type="button"
                  onClick={() => void refreshConnectionStatus()}
                  className="focus-visible:ring-ring rounded font-medium underline outline-none focus-visible:ring-2"
                >
                  {c.retryButton}
                </button>
              ) : null}
            </div>
          ) : null}

          {notice ? (
            <p role="status" className="text-success text-xs">
              {notice}
            </p>
          ) : null}

          {oauthAvailable ? null : setupGuide}
        </div>
  );
}

/** GitHub mark (Octicons, MIT). Decorative: the link text names the action. */
function GitHubMark({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false" className={className}>
      <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
    </svg>
  );
}
