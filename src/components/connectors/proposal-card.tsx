"use client";

import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileDiff,
  GitPullRequest,
  Loader2,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { markConnectionStale } from "./connection-store";
import { describeConnectorFailure } from "./error-messages";
import {
  githubApi,
  safePullRequestUrl,
  type ApiFailure,
  type ProposalDetails,
  type ProposalFile,
  type ProposalStatus,
} from "./github-api";
import type { ProposalSeed } from "./proposal-data";

export interface ProposalCardProps {
  readonly seed: ProposalSeed;
  /** Prefills the composer so the user can ask the model for a new proposal. */
  readonly onRequestFresh: (info: { readonly title: string; readonly baseBranch: string }) => void;
  /** Opens the GitHub connect dialog. */
  readonly onReconnect: () => void;
}

type LoadState =
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly details: ProposalDetails }
  | { readonly phase: "error"; readonly failure: ApiFailure };

/** Server-confirmed outcome of a click (never set optimistically). */
interface ConfirmedOutcome {
  readonly status: "applied" | "applied_unpersisted" | "rejected";
  readonly prUrl: string | null;
  readonly prNumber: number | null;
}

type ActionError =
  | { readonly kind: "reconnect"; readonly failure: ApiFailure }
  | { readonly kind: "fresh"; readonly expired: boolean }
  | { readonly kind: "in_progress" }
  | { readonly kind: "retry"; readonly failure: ApiFailure };

function classifyActionFailure(failure: ApiFailure): ActionError {
  if (failure.status === 410 || failure.code === "PROPOSAL_EXPIRED") {
    return { kind: "fresh", expired: true };
  }
  if (failure.retryable === false) return { kind: "fresh", expired: false };
  if (failure.code === "CONNECTOR_AUTH_INVALID" || failure.code === "CONNECTOR_NOT_CONNECTED") {
    return { kind: "reconnect", failure };
  }
  if (failure.code === "PROPOSAL_IN_PROGRESS") return { kind: "in_progress" };
  return { kind: "retry", failure };
}

function DiffBlock({ diff, label }: { readonly diff: string; readonly label: string }) {
  const lines = diff.split("\n");
  return (
    <pre
      dir="ltr"
      aria-label={label}
      tabIndex={0}
      className="bg-background border-border max-h-72 overflow-auto rounded-md border p-2 text-start font-mono text-[11px] leading-5"
    >
      {lines.map((line, index) => {
        const added = line.startsWith("+") && !line.startsWith("+++");
        const removed = line.startsWith("-") && !line.startsWith("---");
        const hunk = line.startsWith("@@");
        return (
          <span
            key={index}
            data-diff-line={added ? "added" : removed ? "removed" : hunk ? "hunk" : "context"}
            className={cn(
              "block min-w-max px-1",
              added && "bg-success/15 text-success",
              removed && "bg-destructive/15 text-destructive",
              hunk && "text-muted-foreground",
            )}
          >
            {line || " "}
          </span>
        );
      })}
    </pre>
  );
}

function FileRow({ file }: { readonly file: ProposalFile }) {
  const { t } = useLocale();
  const c = t.connectors;
  const [expanded, setExpanded] = useState(false);
  const regionId = useId();
  const actionLabel =
    file.action === "create"
      ? c.proposalActionCreate
      : file.action === "delete"
        ? c.proposalActionDelete
        : c.proposalActionUpdate;

  return (
    <li className="border-border rounded-lg border" data-testid="proposal-file">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-controls={regionId}
        aria-label={(expanded ? c.proposalCollapseFile : c.proposalExpandFile).replace(
          "{path}",
          file.path,
        )}
        className="hover:bg-muted/50 focus-visible:ring-ring flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start outline-none focus-visible:ring-2 sm:min-h-9"
      >
        <ChevronDown
          className={cn("text-muted-foreground size-3.5 shrink-0 transition-transform", expanded && "rotate-180")}
          aria-hidden="true"
        />
        <span dir="ltr" title={file.path} className="min-w-0 flex-1 truncate text-left font-mono text-xs rtl:text-right">
          {file.path}
        </span>
        {file.sensitive ? (
          <span
            data-testid="sensitive-badge"
            className="bg-warning/15 text-warning inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
          >
            <ShieldAlert className="size-3" aria-hidden="true" />
            {c.proposalSensitiveBadge}
          </span>
        ) : null}
        <span className="text-muted-foreground shrink-0 text-[11px]">{actionLabel}</span>
        <span dir="ltr" className="text-success shrink-0 font-mono text-[11px]">
          +{file.additions}
        </span>
        <span dir="ltr" className="text-destructive shrink-0 font-mono text-[11px]">
          −{file.deletions}
        </span>
      </button>
      {expanded ? (
        <div id={regionId} className="space-y-1.5 border-t p-2">
          {file.sensitive ? (
            <p role="note" className="text-warning flex items-start gap-1.5 text-[11px]">
              <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              {c.proposalSensitiveWarning}
            </p>
          ) : null}
          {file.diffPreview.trim() ? (
            <DiffBlock diff={file.diffPreview} label={file.path} />
          ) : (
            <p className="text-muted-foreground text-[11px]">{c.proposalNoDiff}</p>
          )}
        </div>
      ) : null}
    </li>
  );
}

function statusLabel(
  status: ProposalStatus | "applied_unpersisted",
  c: ReturnType<typeof useLocale>["t"]["connectors"],
): string {
  switch (status) {
    case "pending":
      return c.proposalStatusPending;
    case "applying":
      return c.proposalStatusApplying;
    case "applied":
      return c.proposalStatusApplied;
    case "applied_unpersisted":
      return c.proposalStatusUnpersisted;
    case "rejected":
      return c.proposalStatusRejected;
    case "failed":
      return c.proposalStatusFailed;
  }
}

export function ProposalCard({ seed, onRequestFresh, onReconnect }: ProposalCardProps) {
  const { t, dir } = useLocale();
  const c = t.connectors;
  const [load, setLoad] = useState<LoadState>({ phase: "loading" });
  const [busy, setBusy] = useState<"apply" | "reject" | null>(null);
  const [outcome, setOutcome] = useState<ConfirmedOutcome | null>(null);
  const [actionError, setActionError] = useState<ActionError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const busyRef = useRef(false);
  const headingId = useId();

  useEffect(() => {
    const controller = new AbortController();
    // Hydration is a read-only GET; nothing is applied until the user clicks.
    githubApi.getProposal(seed.proposalId, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setLoad(result.ok ? { phase: "ready", details: result.data } : { phase: "error", failure: result });
      },
      () => undefined, // Only AbortError can reject; the request is already cancelled.
    );
    return () => controller.abort();
  }, [seed.proposalId, attempt]);

  const retryHydrate = () => {
    setLoad({ phase: "loading" });
    setAttempt((n) => n + 1);
  };

  const details = load.phase === "ready" ? load.details : null;
  const title = details?.title ?? seed.title;
  const owner = seed.owner;
  const repo = seed.repo;
  const baseBranch = details?.baseBranch ?? seed.baseBranch;
  const targetBranch = details?.targetBranch ?? seed.targetBranch;
  const files: readonly ProposalFile[] | null = details?.files ?? null;

  const effectiveStatus: ProposalStatus | "applied_unpersisted" | null = outcome
    ? outcome.status
    : (details?.status ?? null);
  const prUrl = safePullRequestUrl(outcome ? outcome.prUrl : details?.prUrl);
  const prNumber = outcome ? outcome.prNumber : (details?.prNumber ?? null);

  const integrityFailed = details?.integrity === "failed";
  const terminal =
    effectiveStatus === "applied" ||
    effectiveStatus === "applied_unpersisted" ||
    effectiveStatus === "rejected";
  const fatal = actionError?.kind === "fresh";
  const canAct =
    details !== null &&
    !terminal &&
    effectiveStatus !== "applying" &&
    !fatal;

  async function handleApprove() {
    if (busyRef.current || !canAct || integrityFailed) return;
    busyRef.current = true;
    setBusy("apply");
    setActionError(null);
    try {
      const result = await githubApi.applyProposal(seed.proposalId);
      if (result.ok) {
        // Only the server-confirmed body decides the status; 202 = PR exists but row not persisted.
        const unpersisted = result.status === 202 || result.data.status === "applied_unpersisted";
        setOutcome({
          status: unpersisted ? "applied_unpersisted" : "applied",
          prUrl: result.data.prUrl ?? null,
          prNumber: result.data.prNumber ?? null,
        });
      } else {
        const classified = classifyActionFailure(result);
        if (classified.kind === "reconnect") markConnectionStale();
        setActionError(classified);
      }
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function handleReject() {
    if (busyRef.current || !canAct) return;
    busyRef.current = true;
    setBusy("reject");
    setActionError(null);
    try {
      const result = await githubApi.rejectProposal(seed.proposalId);
      if (result.ok) {
        setOutcome({ status: "rejected", prUrl: null, prNumber: null });
      } else {
        setActionError(classifyActionFailure(result));
      }
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  const repoLabel = owner && repo ? `${owner}/${repo}` : null;

  return (
    <section
      dir={dir}
      aria-labelledby={headingId}
      aria-busy={load.phase === "loading" || busy !== null}
      data-testid="proposal-card"
      data-status={effectiveStatus ?? "loading"}
      className="border-border bg-card/80 w-full overflow-hidden rounded-xl border text-xs"
    >
      <header className="border-border flex items-start gap-2 border-b px-3 py-2.5">
        <GitPullRequest className="text-accent-blue mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">
            {c.proposalCardLabel}
          </p>
          <h4 id={headingId} dir="auto" className="text-foreground text-sm font-semibold break-words">
            {title}
          </h4>
          <dl className="text-muted-foreground mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
            {repoLabel ? (
              <>
                <dt>{c.proposalRepo}</dt>
                <dd dir="ltr" title={repoLabel} className="text-foreground truncate text-left font-mono rtl:text-right">
                  {repoLabel}
                </dd>
              </>
            ) : null}
            {baseBranch ? (
              <>
                <dt>{c.proposalBase}</dt>
                <dd dir="ltr" title={baseBranch} className="text-foreground truncate text-left font-mono rtl:text-right">
                  {baseBranch}
                </dd>
              </>
            ) : null}
            {targetBranch ? (
              <>
                <dt>{c.proposalTarget}</dt>
                <dd dir="ltr" title={targetBranch} className="text-foreground truncate text-left font-mono rtl:text-right">
                  {targetBranch}
                </dd>
              </>
            ) : null}
          </dl>
        </div>
        {effectiveStatus ? (
          <span
            data-testid="proposal-status"
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
              effectiveStatus === "applied" || effectiveStatus === "applied_unpersisted"
                ? "bg-success/15 text-success"
                : effectiveStatus === "rejected"
                  ? "bg-muted text-muted-foreground"
                  : effectiveStatus === "failed"
                    ? "bg-destructive/10 text-destructive"
                    : "bg-accent-blue/10 text-accent-blue",
            )}
          >
            {statusLabel(effectiveStatus, c)}
          </span>
        ) : null}
      </header>

      <div className="space-y-2 px-3 py-2.5">
        {load.phase === "loading" ? (
          <p role="status" className="text-muted-foreground flex items-center gap-2">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {c.proposalLoading}
          </p>
        ) : null}

        {load.phase === "error" ? (
          <div role="alert" className="text-destructive flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span className="flex-1">
              {load.failure.status === 503
                ? c.errorUnavailable
                : c.proposalLoadError}
            </span>
            <button
              type="button"
              onClick={retryHydrate}
              className="focus-visible:ring-ring rounded font-medium underline outline-none focus-visible:ring-2"
            >
              {c.retryButton}
            </button>
          </div>
        ) : null}

        {integrityFailed ? (
          <p
            role="alert"
            data-testid="integrity-warning"
            className="border-destructive/40 bg-destructive/10 text-destructive flex items-start gap-2 rounded-lg border p-2 font-medium"
          >
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {c.proposalIntegrityFailed}
          </p>
        ) : null}

        {files ? (
          <div>
            <p className="text-muted-foreground mb-1 flex items-center gap-1.5 text-[11px] font-medium">
              <FileDiff className="size-3" aria-hidden="true" />
              {c.proposalFiles} ({files.length})
            </p>
            <ul className="space-y-1.5">
              {files.map((file) => (
                <FileRow key={file.path} file={file} />
              ))}
            </ul>
          </div>
        ) : seed.files.length > 0 ? (
          <ul className="space-y-1" aria-label={c.proposalFiles}>
            {seed.files.map((file) => (
              <li key={file.path} dir="ltr" className="text-muted-foreground truncate font-mono text-[11px]">
                {file.path}
              </li>
            ))}
          </ul>
        ) : null}

        {effectiveStatus === "applied" || effectiveStatus === "applied_unpersisted" ? (
          <div className="space-y-1">
            {prUrl ? (
              <a
                href={prUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-blue focus-visible:ring-ring inline-flex items-center gap-1 rounded font-medium underline outline-none focus-visible:ring-2"
              >
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                {prNumber
                  ? c.proposalViewPr.replace("{number}", String(prNumber))
                  : c.proposalViewPrNoNumber}
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            ) : null}
            {effectiveStatus === "applied_unpersisted" ? (
              <p role="status" data-testid="unpersisted-notice" className="text-warning">
                {c.proposalUnpersistedNotice}
              </p>
            ) : null}
          </div>
        ) : null}

        {effectiveStatus === "rejected" ? (
          <p role="status" className="text-muted-foreground">
            {c.proposalRejectedNotice}
          </p>
        ) : null}

        {actionError ? (
          <div role="alert" data-testid="proposal-error" className="text-destructive space-y-1.5">
            <p className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {actionError.kind === "fresh"
                  ? actionError.expired
                    ? c.proposalExpired
                    : c.proposalNotRetryable
                  : actionError.kind === "reconnect"
                    ? c.proposalReconnectPrompt
                    : actionError.kind === "in_progress"
                      ? c.proposalInProgress
                      : describeConnectorFailure(actionError.failure, c) || c.proposalGenericError}
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              {actionError.kind === "fresh" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onRequestFresh({ title, baseBranch })}
                >
                  {c.proposalRequestFresh}
                </Button>
              ) : null}
              {actionError.kind === "reconnect" ? (
                <Button type="button" size="sm" variant="outline" onClick={onReconnect}>
                  {c.proposalReconnect}
                </Button>
              ) : null}
              {actionError.kind === "reconnect" ||
              actionError.kind === "in_progress" ||
              actionError.kind === "retry" ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => void handleApprove()} disabled={busy !== null}>
                  {c.proposalRetry}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {canAct || busy !== null ? (
          <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap">
            <Button
              type="button"
              onClick={() => void handleApprove()}
              disabled={busy !== null || integrityFailed || !canAct}
              className="h-10 sm:h-8"
            >
              {busy === "apply" ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  {c.proposalApproving}
                </>
              ) : (
                c.proposalApprove
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleReject()}
              disabled={busy !== null || !canAct}
              className="h-10 sm:h-8"
            >
              {busy === "reject" ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  {c.proposalRejecting}
                </>
              ) : (
                c.proposalReject
              )}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
