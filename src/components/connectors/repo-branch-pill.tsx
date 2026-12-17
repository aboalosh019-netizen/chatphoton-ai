"use client";

import {
  AlertCircle,
  ArrowLeft,
  GitBranch,
  Loader2,
  Lock,
  TriangleAlert,
  X,
} from "lucide-react";
import { useRef, useState } from "react";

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
import { cn } from "@/lib/utils";

import {
  formatConnectorTarget,
  sanitizeConnectorContext,
  type ConnectorChatContext,
} from "./connector-context";
import {
  getConnectionSnapshot,
  refreshConnectionStatus,
  useGitHubConnection,
} from "./connection-store";
import { describeConnectorFailure } from "./error-messages";
import {
  githubApi,
  type ApiFailure,
  type GitHubBranchList,
  type GitHubRepoSummary,
} from "./github-api";

interface ListState<T> {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly items: readonly T[];
  readonly error: ApiFailure | null;
}

const EMPTY_LIST = { status: "idle", items: [], error: null } as const;
const SEARCH_DEBOUNCE_MS = 300;

export interface RepoBranchPillProps {
  /** Repository attached to the CURRENT conversation (null = detached). */
  readonly context: ConnectorChatContext | null;
  readonly onChange: (context: ConnectorChatContext | null) => void;
  /** Result of `modelSupportsScopedTools(selectedModel)`; never derived from a provider name. */
  readonly modelSupportsTools: boolean;
  readonly onOpenConnect: () => void;
  readonly disabled?: boolean;
}

export function RepoBranchPill({
  context,
  onChange,
  modelSupportsTools,
  onOpenConnect,
  disabled = false,
}: RepoBranchPillProps) {
  const { t, dir } = useLocale();
  const c = t.connectors;
  const conn = useGitHubConnection({ autoLoad: false });

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [repos, setRepos] = useState<ListState<GitHubRepoSummary>>(EMPTY_LIST);
  const [pickedRepo, setPickedRepo] = useState<GitHubRepoSummary | null>(null);
  const [branches, setBranches] = useState<ListState<GitHubBranchList["branches"][number]>>(EMPTY_LIST);
  const [branchMeta, setBranchMeta] = useState<{ canPush: boolean | null; defaultBranch: string } | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const attached = context !== null;
  const unsupported = attached && !modelSupportsTools;
  const target = context ? formatConnectorTarget(context) : "";

  function failWith(setter: (s: ListState<never>) => void, failure: ApiFailure) {
    setter({ status: "error", items: [], error: failure });
  }

  async function loadRepos(q: string) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRepos((prev) => ({ status: "loading", items: prev.items, error: null }));
    try {
      const result = await githubApi.listRepos(q, controller.signal);
      if (controller.signal.aborted) return;
      if (result.ok) {
        setRepos({ status: "ready", items: result.data.repositories, error: null });
      } else {
        failWith(setRepos as (s: ListState<never>) => void, result);
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) throw error;
    }
  }

  async function loadBranches(repo: GitHubRepoSummary) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPickedRepo(repo);
    setBranchMeta(null);
    setBranches({ status: "loading", items: [], error: null });
    try {
      const result = await githubApi.listBranches(repo.owner, repo.name, controller.signal);
      if (controller.signal.aborted) return;
      if (result.ok) {
        const sorted = [...result.data.branches].sort((a, b) =>
          a.name === result.data.defaultBranch ? -1 : b.name === result.data.defaultBranch ? 1 : 0,
        );
        setBranchMeta({ canPush: result.data.canPush, defaultBranch: result.data.defaultBranch });
        setBranches({ status: "ready", items: sorted, error: null });
      } else {
        failWith(setBranches as (s: ListState<never>) => void, result);
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) throw error;
    }
  }

  async function handleOpen() {
    setOpen(true);
    setQuery("");
    setPickedRepo(null);
    setPickError(null);
    setRepos(EMPTY_LIST);
    setBranches(EMPTY_LIST);
    await refreshConnectionStatus();
    if (getConnectionSnapshot().status?.connected) await loadRepos("");
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      abortRef.current?.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    }
  }

  const statusKnown = conn.phase === "ready" || conn.phase === "error";
  const connected = conn.status?.connected === true;

  function handleSearch(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void loadRepos(value.trim()), SEARCH_DEBOUNCE_MS);
  }

  function handlePickBranch(branchName: string) {
    if (!pickedRepo) return;
    const next = sanitizeConnectorContext({
      provider: "github",
      owner: pickedRepo.owner,
      repo: pickedRepo.name,
      branch: branchName,
    });
    if (!next) {
      setPickError(c.errorGeneric);
      return;
    }
    onChange(next);
    handleOpenChange(false);
  }

  function handleDetach() {
    onChange(null);
    handleOpenChange(false);
  }

  const listError = (pickedRepo ? branches.error : repos.error) ?? null;
  const loadingStatus = open && !statusKnown;

  return (
    <>
      <span
        className={cn(
          "inline-flex max-w-full min-w-0 items-center rounded-full border text-xs transition-colors",
          attached
            ? unsupported
              ? "border-warning/50 bg-warning/10 text-warning"
              : "border-border bg-muted/60 text-foreground"
            : "border-transparent text-muted-foreground",
        )}
        data-testid="repo-pill"
        data-state={attached ? (unsupported ? "attached-unsupported" : "attached") : "detached"}
      >
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          onClick={() => void handleOpen()}
          aria-haspopup="dialog"
          aria-label={attached ? c.pillAttachedAria.replace("{target}", target) : c.pillAttachAria}
          title={unsupported ? c.pillModelUnsupported : attached ? target : c.pillAttachAria}
          className={cn(
            "focus-visible:ring-ring hover:bg-muted/80 flex h-9 min-w-0 items-center gap-1.5 rounded-full px-2.5 font-medium outline-none focus-visible:ring-2 sm:h-8",
            attached && "pe-1",
          )}
        >
          {unsupported ? (
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          {attached ? (
            <span dir="ltr" className="max-w-[9.5rem] truncate font-mono sm:max-w-[16rem]">
              {target}
            </span>
          ) : (
            <span className="hidden sm:inline">{c.pillAttach}</span>
          )}
        </button>
        {attached ? (
          <button
            type="button"
            disabled={disabled}
            onClick={handleDetach}
            aria-label={c.pillDetach}
            title={c.pillDetach}
            className="focus-visible:ring-ring hover:bg-muted/80 me-0.5 flex size-8 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 sm:size-7"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        ) : null}
      </span>
      {unsupported ? (
        <span role="note" className="text-warning hidden text-[11px] sm:inline">
          {c.pillModelUnsupportedShort}
        </span>
      ) : null}

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          dir={dir}
          className="flex max-h-[85dvh] flex-col gap-3 sm:max-w-md"
          onCloseAutoFocus={(event) => {
            // Controlled dialog has no Radix trigger: return focus to the pill explicitly.
            event.preventDefault();
            triggerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <GitBranch className="size-4" aria-hidden="true" />
              {pickedRepo
                ? c.pillChooseBranch.replace("{repo}", pickedRepo.fullName)
                : c.pillChangeRepo}
            </DialogTitle>
            <DialogDescription className="sr-only">{c.dialogDescription}</DialogDescription>
          </DialogHeader>

          {unsupported ? (
            <p role="note" className="border-warning/40 bg-warning/10 text-warning rounded-lg border p-2 text-[11px]">
              {c.pillModelUnsupported}
            </p>
          ) : null}

          {loadingStatus ? (
            <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {c.statusChecking}
            </p>
          ) : conn.unavailable ? (
            <p role="alert" className="text-destructive text-xs">
              {c.errorUnavailable}
            </p>
          ) : !connected ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-muted-foreground text-xs">{c.pillConnectFirst}</p>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  handleOpenChange(false);
                  onOpenConnect();
                }}
              >
                {c.pillConnectAction}
              </Button>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              {pickedRepo ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  onClick={() => {
                    abortRef.current?.abort();
                    setPickedRepo(null);
                    setBranches(EMPTY_LIST);
                    setRepos((prev) => ({ ...prev, status: prev.items.length ? "ready" : "idle" }));
                  }}
                >
                  <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
                  {c.pillBack}
                </Button>
              ) : (
                <Input
                  dir="ltr"
                  value={query}
                  onChange={(e) => handleSearch(e.target.value)}
                  placeholder={c.pillSearchPlaceholder}
                  aria-label={c.pillSearchPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                />
              )}

              {pickedRepo && branchMeta?.canPush === false ? (
                <p role="note" className="text-warning text-[11px]">
                  {c.pillReadOnly}
                </p>
              ) : null}

              <ul
                className="border-border -mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto rounded-lg border p-1"
                aria-busy={(pickedRepo ? branches : repos).status === "loading"}
              >
                {(pickedRepo ? branches : repos).status === "loading" &&
                (pickedRepo ? branches : repos).items.length === 0 ? (
                  <li role="status" className="text-muted-foreground flex items-center gap-2 p-2 text-xs">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    {pickedRepo ? c.pillLoadingBranches : c.pillLoadingRepos}
                  </li>
                ) : null}

                {listError ? (
                  <li role="alert" className="text-destructive flex items-start gap-2 p-2 text-xs">
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span className="flex-1">{describeConnectorFailure(listError, c) || c.pillLoadError}</span>
                    {listError.code === "CONNECTOR_AUTH_INVALID" ||
                    listError.code === "CONNECTOR_NOT_CONNECTED" ? (
                      <button
                        type="button"
                        className="font-medium underline"
                        onClick={() => {
                          handleOpenChange(false);
                          onOpenConnect();
                        }}
                      >
                        {c.pillConnectAction}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="font-medium underline"
                        onClick={() =>
                          void (pickedRepo ? loadBranches(pickedRepo) : loadRepos(query.trim()))
                        }
                      >
                        {c.retryButton}
                      </button>
                    )}
                  </li>
                ) : null}

                {!pickedRepo &&
                  repos.items.map((repo) => (
                    <li key={repo.fullName}>
                      <button
                        type="button"
                        onClick={() => void loadBranches(repo)}
                        className="hover:bg-muted focus-visible:ring-ring flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1.5 text-start outline-none focus-visible:ring-2 sm:min-h-9"
                      >
                        <span dir="ltr" title={repo.fullName} className="min-w-0 flex-1 truncate text-left font-mono text-xs rtl:text-right">
                          {repo.fullName}
                        </span>
                        {repo.isPrivate ? (
                          <span className="text-muted-foreground inline-flex items-center gap-0.5 text-[11px]">
                            <Lock className="size-3" aria-hidden="true" />
                            {c.pillPrivate}
                          </span>
                        ) : null}
                        {repo.canPush === false ? (
                          <span className="text-warning text-[11px]">{c.pillReadOnly}</span>
                        ) : null}
                      </button>
                    </li>
                  ))}

                {pickedRepo &&
                  branches.items.map((branch) => (
                    <li key={branch.name}>
                      <button
                        type="button"
                        onClick={() => handlePickBranch(branch.name)}
                        aria-current={
                          context?.owner === pickedRepo.owner &&
                          context?.repo === pickedRepo.name &&
                          context?.branch === branch.name
                            ? "true"
                            : undefined
                        }
                        className="hover:bg-muted focus-visible:ring-ring flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1.5 text-start outline-none focus-visible:ring-2 sm:min-h-9"
                      >
                        <GitBranch className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
                        <span dir="ltr" title={branch.name} className="min-w-0 flex-1 truncate text-left font-mono text-xs rtl:text-right">
                          {branch.name}
                        </span>
                        {branch.isProtected ? (
                          <span className="text-muted-foreground text-[11px]">{c.pillProtected}</span>
                        ) : null}
                      </button>
                    </li>
                  ))}

                {!listError &&
                (pickedRepo ? branches : repos).status === "ready" &&
                (pickedRepo ? branches : repos).items.length === 0 ? (
                  <li className="text-muted-foreground p-2 text-xs">
                    {pickedRepo ? c.pillNoBranches : c.pillNoRepos}
                  </li>
                ) : null}
              </ul>

              {pickError ? (
                <p role="alert" className="text-destructive text-xs">
                  {pickError}
                </p>
              ) : null}

              {attached ? (
                <Button type="button" variant="outline" size="sm" onClick={handleDetach}>
                  {c.pillDetach}
                </Button>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
