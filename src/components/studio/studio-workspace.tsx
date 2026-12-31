"use client";

import {
  ArrowLeft,
  ArrowUp,
  Check,
  CloudOff,
  FileCode2,
  FolderOpen,
  Hammer,
  Languages,
  Loader2,
  MessageSquare,
  Plus,
  Sparkles,
  Square,
  TriangleAlert,
  Eye,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { useLocale } from "@/components/providers/locale-provider";
import { StudioArtifactStage } from "@/components/studio/studio-artifact-stage";
import {
  composeStudioReply,
  continuationTrailingProse,
  detectStudioPhase,
  extractStudioProject,
  isCodeTruncated,
  readStudioTitle,
  stitchContinuedCode,
  stripStudioCode,
  toSafeHtmlFilename,
  type StudioPhase,
} from "@/components/studio/studio-code-extractor";
import {
  StudioLaunchpad,
  StudioModelSelect,
} from "@/components/studio/studio-launchpad";
import {
  INITIAL_SESSION_STATE,
  decideHandoff,
  estimateHistoryChars,
  formatSessionLabel,
  isContextLimitError,
  planHandoff,
  prependBrief,
  type HandoffMarker,
  type StudioSessionState,
} from "@/components/studio/studio-handoff";
import {
  activeBoundaryIndex,
  buildAutoSummary,
  buildCheckpointHistory,
  countTurnsSinceBoundary,
  findLastCheckpointIndex,
  normalizeCheckpointSummary,
  resolveCheckpointVersion,
  shouldSuggestMemoryRefresh,
  type MemoryCheckpoint,
} from "@/components/studio/studio-memory";
import {
  MemoryCheckpointDivider,
  MemoryRefreshButton,
  MemoryRefreshDialog,
  MemoryRefreshSuggestion,
} from "@/components/studio/studio-memory-refresh";
import {
  createStudioSaveQueue,
  restoreProject,
  restoreVersionContext,
  serializeTimeline,
  serializeVersionTimeline,
  timelineUserTurns,
  toPromptSummary,
  type SaveJobOutcome,
  type StudioSaveQueue,
  type StudioSaveState,
} from "@/components/studio/studio-project-sync";
import {
  appendVersion,
  createProject,
  deleteProject,
  getProject,
  keyFor,
  listProjects,
  readProjectIdFromUrl,
  updateProject,
  writeProjectIdToUrl,
} from "@/components/studio/studio-projects-api";
import { StudioProjectsDrawer } from "@/components/studio/studio-projects-drawer";
import type { Dictionary } from "@/config/i18n";
import {
  findVerifiedModelById,
  isAllowedModelId,
  type VerifiedModelId,
} from "@/config/models";
import { parseChatSseStream } from "@/lib/chat/sse";
import {
  deriveStudioProjectTitle,
  type StudioProjectSummary,
  type StudioProjectVersionDto,
} from "@/lib/studio/projects";
import { cn } from "@/lib/utils";
import {
  MESSAGE_CHAR_BUDGET,
  buildApiHistory,
  buildProjectPayload,
  clampText,
  createVersion,
  findDocumentStart,
  isCompleteProjectReply,
  resolveViewedVersion,
  type ApiMessage,
  type StudioProjectPayload,
  type StudioVersion,
} from "@/components/studio/studio-versions";

const STUDIO_DEFAULT_MODEL_ID: VerifiedModelId =
  findVerifiedModelById("nemotron-3-ultra-550b")?.id ?? "gemini-3.5-flash-lite";

/** UI flush cadence for streamed text (keeps re-renders off the per-token path). */
const STREAM_FLUSH_MS = 80;
/** Silent continuation requests fired automatically for a truncated build. */
const MAX_AUTO_CONTINUES = 2;

type MessageStatus = "streaming" | "done" | "stopped" | "error";

interface StudioMessage {
  readonly id: string;
  /**
   * `handoff` is a timeline divider marking the start of a fresh session;
   * `checkpoint` is a Memory Refresh marker (model context restarts there).
   */
  readonly role: "user" | "assistant" | "handoff" | "checkpoint";
  readonly content: string;
  readonly status: MessageStatus;
  readonly errorMessage?: string;
  readonly handoff?: HandoffMarker;
  readonly checkpoint?: MemoryCheckpoint;
}

type ChatTurn = StudioMessage & { readonly role: "user" | "assistant" };

const chatTurns = (list: readonly StudioMessage[]): ChatTurn[] =>
  list.filter((m): m is ChatTurn => m.role === "user" || m.role === "assistant");

type StreamOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "aborted" }
  | {
      readonly kind: "error";
      readonly message: string;
      readonly contextLimit: boolean;
      /** The server will not continue this build; retrying cannot help. */
      readonly continueRefused?: boolean;
    };

interface PendingContinue {
  readonly assistantId: string;
  readonly prompt: string;
  /** Project the unfinished reply was editing; `null` for a first build. */
  readonly project: StudioProjectPayload | null;
}

type SaveState = StudioSaveState;

/** Automatic retries (same idempotency key) before showing "Save failed". */
const MAX_AUTO_SAVE_RETRIES = 2;

interface SaveJob {
  readonly version: StudioVersion;
  readonly title: string;
  readonly model: string;
  readonly conversationId: string | null;
  readonly epoch: number;
}

type PendingNavigation =
  | { readonly kind: "new" }
  | { readonly kind: "open"; readonly projectId: string };

interface ApiErrorPayload {
  readonly error?: string;
  readonly message?: string;
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = window.setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/** Light cleanup of markdown markers for the compact agent transcript. */
function toPlainProse(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .trim();
}

function HandoffDivider({
  marker,
  labels,
}: {
  readonly marker: HandoffMarker;
  readonly labels: Dictionary["studio"];
}) {
  return (
    <div role="separator" className="studio-enter flex items-center gap-2 py-1">
      <span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-transparent to-violet-400/30" />
      <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/25 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-medium text-violet-100/90">
        <Sparkles className="size-3" aria-hidden="true" />
        {formatSessionLabel(labels.handoffDivider, marker.sessionNumber, marker.versionNumber)}
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-gradient-to-l from-transparent to-violet-400/30" />
    </div>
  );
}

function PhaseTracker({
  phase,
  status,
  labels,
}: {
  readonly phase: StudioPhase;
  readonly status: MessageStatus;
  readonly labels: Dictionary["studio"];
}) {
  if (status === "error") {
    return (
      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-300">
        <TriangleAlert className="size-3.5" aria-hidden="true" />
        {labels.phaseError}
      </div>
    );
  }

  const steps: { key: StudioPhase; label: string }[] = [
    { key: "planning", label: labels.phasePlanning },
    { key: "building", label: labels.phaseBuilding },
    { key: "ready", label: status === "stopped" ? labels.phaseStopped : labels.phaseReady },
  ];
  const activeIndex = steps.findIndex((step) => step.key === phase);

  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-live="polite">
      {steps.map((step, index) => {
        const done = index < activeIndex || (index === activeIndex && status !== "streaming");
        const current = index === activeIndex && status === "streaming";
        return (
          <li key={step.key} className="flex items-center gap-1.5">
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={cn("h-px w-3", index <= activeIndex ? "bg-violet-400/50" : "bg-white/10")}
              />
            ) : null}
            <span
              aria-current={current ? "step" : undefined}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                current && "border-violet-400/40 bg-violet-500/15 text-violet-100",
                done && !current && "border-emerald-400/25 bg-emerald-500/10 text-emerald-200",
                status === "stopped" && step.key === "ready" && "border-amber-400/30 bg-amber-500/10 text-amber-200",
                !current && !done && "border-white/[0.07] text-white/50",
              )}
            >
              {current ? (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              ) : done ? (
                status === "stopped" && step.key === "ready" ? (
                  <Square className="size-2.5" aria-hidden="true" />
                ) : (
                  <Check className="size-3" aria-hidden="true" />
                )
              ) : null}
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function AssistantTurn({
  message,
  labels,
  version,
  selected,
  completing,
  canContinue,
  onOpenPreview,
  onContinue,
}: {
  readonly message: StudioMessage;
  readonly labels: Dictionary["studio"];
  readonly version: StudioVersion | undefined;
  readonly selected: boolean;
  readonly completing: boolean;
  readonly canContinue: boolean;
  readonly onOpenPreview: () => void;
  readonly onContinue: () => void;
}) {
  const streaming = message.status === "streaming";
  const phase = detectStudioPhase(message.content, streaming);
  const prose = useMemo(() => toPlainProse(stripStudioCode(message.content)), [message.content]);
  const project = useMemo(() => extractStudioProject(message.content), [message.content]);
  const lineCount = project ? project.html.split("\n").length : 0;

  return (
    <div className="studio-enter flex gap-3">
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500/30 to-fuchsia-500/10 ring-1 ring-white/10">
        <Hammer className="size-3.5 text-violet-200" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-white/80">{labels.agent}</span>
          <PhaseTracker phase={phase} status={message.status} labels={labels} />
        </div>

        {prose ? (
          <p dir="auto" className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-white/65">
            {prose}
          </p>
        ) : null}

        {project ? (
          <button
            type="button"
            onClick={onOpenPreview}
            aria-pressed={selected}
            className={cn(
              "flex w-full items-center gap-3 rounded-xl border bg-white/[0.03] px-3 py-2.5 text-start transition-colors hover:border-white/15 hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60",
              selected ? "border-violet-400/35" : "border-white/[0.07]",
            )}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-200">
              <FileCode2 className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-white/85">{labels.projectFile}</span>
              <span className="block text-[11px] text-white/40">
                {version ? (
                  <>
                    <span dir="ltr">v{version.versionNumber}</span> ·{" "}
                  </>
                ) : null}
                HTML · {lineCount.toLocaleString()} {lineCount === 1 ? labels.line : labels.lines}
              </span>
            </span>
            {streaming ? (
              <Loader2 className="size-3.5 animate-spin text-violet-300" aria-hidden="true" />
            ) : (
              <Eye className="size-3.5 text-white/40" aria-hidden="true" />
            )}
          </button>
        ) : null}

        {streaming && completing ? (
          <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-violet-200/80" aria-live="polite">
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            {labels.completingBuild}
          </p>
        ) : null}

        {canContinue ? (
          <button
            type="button"
            onClick={onContinue}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-violet-400/30 bg-violet-500/15 px-3 text-xs font-medium text-violet-100 transition-colors hover:bg-violet-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
          >
            <Hammer className="size-3.5" aria-hidden="true" />
            {labels.continueBuilding}
          </button>
        ) : null}

        {message.status === "error" && message.errorMessage ? (
          <p className="rounded-lg border border-rose-400/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {message.errorMessage}
          </p>
        ) : null}

        {message.status === "done" && !project && message.content.trim() ? (
          <p className="text-[11px] text-white/55">{labels.noCodeNotice}</p>
        ) : null}
      </div>
    </div>
  );
}

function SaveIndicator({
  state,
  labels,
  onRetry,
}: {
  readonly state: SaveState;
  readonly labels: Dictionary["studio"];
  readonly onRetry: () => void;
}) {
  if (state === "idle") return null;
  if (state === "error") {
    return (
      <button
        type="button"
        onClick={onRetry}
        aria-label={`${labels.saveFailed}: ${labels.saveRetry}`}
        title={`${labels.saveFailed} — ${labels.saveRetry}`}
        className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[11px] font-medium text-rose-200 hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/60"
      >
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">{labels.saveFailed} ·</span>
        <span>{labels.saveRetry}</span>
      </button>
    );
  }
  const content =
    state === "saving"
      ? { Icon: Loader2, text: labels.saving, cls: "text-white/45", spin: true }
      : state === "saved"
        ? { Icon: Check, text: labels.saved, cls: "text-emerald-300/70", spin: false }
        : { Icon: CloudOff, text: labels.historyUnavailable, cls: "text-amber-200/70", spin: false };
  return (
    <span
      role="status"
      aria-label={content.text}
      title={content.text}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1 px-1.5 text-[11px] font-medium",
        content.cls,
      )}
    >
      <content.Icon className={cn("size-3.5 shrink-0", content.spin && "animate-spin")} aria-hidden="true" />
      <span className={cn("truncate", state === "unavailable" ? "hidden xl:inline" : "hidden sm:inline")}>
        {content.text}
      </span>
    </span>
  );
}

export function StudioWorkspace() {
  const { t, locale, toggleLocale } = useLocale();
  const labels = t.studio;

  const [messages, setMessages] = useState<StudioMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [modelId, setModelId] = useState<VerifiedModelId>(STUDIO_DEFAULT_MODEL_ID);
  const [mobileTab, setMobileTab] = useState<"chat" | "preview">("chat");
  const [draft, setDraft] = useState("");
  const [versions, setVersions] = useState<StudioVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [pendingContinue, setPendingContinue] = useState<PendingContinue | null>(null);
  const [completing, setCompleting] = useState(false);
  const [session, setSession] = useState<StudioSessionState>(INITIAL_SESSION_STATE);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [projects, setProjects] = useState<StudioProjectSummary[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loadingProject, setLoadingProject] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [pendingNav, setPendingNav] = useState<PendingNavigation | null>(null);
  const [flushingNav, setFlushingNav] = useState(false);
  const [memoryDialogOpen, setMemoryDialogOpen] = useState(false);
  /** Memory boundary index at which the refresh suggestion was dismissed. */
  const [suggestionDismissedAt, setSuggestionDismissedAt] = useState<number | null>(null);

  const conversationIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeAssistantIdRef = useRef<string | null>(null);
  const bufferRef = useRef("");
  const flushTimerRef = useRef<number | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  // Cloud history: latest-render mirrors for async callbacks + save queue.
  const messagesRef = useRef<StudioMessage[]>([]);
  const versionsRef = useRef<StudioVersion[]>([]);
  const sessionRef = useRef<StudioSessionState>(INITIAL_SESSION_STATE);
  const projectIdRef = useRef<string | null>(null);
  const historyUnavailableRef = useRef(false);
  const epochRef = useRef(0);
  const saveQueueRef = useRef<StudioSaveQueue<SaveJob> | null>(null);
  /** versionId -> idempotency key, reused by every retry of that save. */
  const saveKeysRef = useRef(new Map<string, string>());

  const hasStarted = messages.length > 0;

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (flushTimerRef.current) window.clearTimeout(flushTimerRef.current);
      saveQueueRef.current?.dispose();
    },
    [],
  );

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (saveQueueRef.current?.hasPending()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    const node = transcriptRef.current;
    if (node) node.scrollTop = node.scrollHeight;
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    versionsRef.current = versions;
  }, [versions]);

  const markHistoryUnavailable = useCallback(() => {
    historyUnavailableRef.current = true;
    saveQueueRef.current?.setUnavailable(true);
    setHistoryUnavailable(true);
    setSaveState("unavailable");
    setPendingNav(null);
  }, []);

  const upsertProjectSummary = useCallback((summary: StudioProjectSummary) => {
    setProjects((prev) =>
      [summary, ...prev.filter((p) => p.id !== summary.id)].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
    );
  }, []);

  const refreshProjects = useCallback(async () => {
    setProjectsLoading(true);
    const res = await listProjects();
    setProjectsLoading(false);
    if (res.ok) {
      setProjects(res.data.projects);
      if (historyUnavailableRef.current) {
        historyUnavailableRef.current = false;
        saveQueueRef.current?.setUnavailable(false);
        setHistoryUnavailable(false);
        setSaveState((prev) => (prev === "unavailable" ? "idle" : prev));
      }
    } else if (res.kind === "unavailable") {
      markHistoryUnavailable();
    }
  }, [markHistoryUnavailable]);

  const attachProject = useCallback((id: string | null) => {
    projectIdRef.current = id;
    setProjectId(id);
    writeProjectIdToUrl(id);
  }, []);

  const getSaveQueue = useCallback((): StudioSaveQueue<SaveJob> => {
    if (!saveQueueRef.current) {
      saveQueueRef.current = createStudioSaveQueue<SaveJob>({
        maxAutoRetries: MAX_AUTO_SAVE_RETRIES,
        onStateChange: (next) => {
          if (next === "unavailable") {
            historyUnavailableRef.current = true;
            setHistoryUnavailable(true);
            setPendingNav(null);
          } else if (next === "saved") {
            setPendingNav(null);
          }
          setSaveState(next);
        },
        run: async (job): Promise<SaveJobOutcome> => {
          if (job.epoch !== epochRef.current) return "saved";
          const key = keyFor(saveKeysRef.current, job.version.id);
          const pid = projectIdRef.current;
          const versionPayload = {
            promptSummary: job.version.promptSummary,
            code: job.version.code,
            lineCount: job.version.lineCount,
            sessionNumber: job.version.sessionNumber ?? 1,
            timeline: [...(job.version.timeline ?? [])],
          };
          const result = pid
            ? await appendVersion(pid, {
                ...versionPayload,
                idempotencyKey: key,
                activeConversationId: job.conversationId,
              })
            : await createProject({
                title: job.title,
                model: job.model,
                idempotencyKey: key,
                activeConversationId: job.conversationId,
                sessionNumber: versionPayload.sessionNumber,
                timeline: versionPayload.timeline,
                version: versionPayload,
              });

          // Workspace was reset or another project opened meanwhile: drop the result.
          if (job.epoch !== epochRef.current) return "saved";

          if (result.ok) {
            const { project, version } = result.data;
            if (!pid) attachProject(project.id);
            const saved: StudioProjectVersionDto | null = version;
            if (saved) {
              // The server allocates version numbers; adopt its value.
              setVersions((prev) =>
                prev.map((v) =>
                  v.id === job.version.id
                    ? { ...v, versionNumber: saved.versionNumber, savedProjectId: project.id }
                    : v,
                ),
              );
            }
            upsertProjectSummary(project);
            return "saved";
          }

          if (result.kind === "unavailable") {
            return "unavailable";
          }
          if (result.kind === "not_found" && pid) {
            // Project deleted elsewhere: re-create it from this build on the next try.
            attachProject(null);
            return "retry";
          }
          if (result.kind === "invalid" || result.kind === "unauthorized") {
            return "fatal";
          }
          return "retry";
        },
      });
    }
    return saveQueueRef.current;
  }, [attachProject, upsertProjectSummary]);

  /** Manual retry: reuses the same idempotency key for the pending save. */
  const retrySave = () => {
    getSaveQueue().retry();
  };

  const queueVersionSave = (version: StudioVersion) => {
    if (historyUnavailableRef.current) return;
    const firstPrompt = messagesRef.current.find((m) => m.role === "user")?.content ?? "";
    getSaveQueue().enqueue({
      version,
      title: deriveStudioProjectTitle(firstPrompt, labels.untitledProject),
      model: modelId,
      conversationId: conversationIdRef.current,
      epoch: epochRef.current,
    });
  };

  const patchMessage = useCallback(
    (id: string, patch: Partial<Omit<StudioMessage, "id" | "role">>) => {
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
    },
    [],
  );

  const cancelFlush = () => {
    if (flushTimerRef.current) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  };

  const scheduleFlush = (assistantId: string) => {
    if (flushTimerRef.current) return;
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      patchMessage(assistantId, { content: bufferRef.current });
    }, STREAM_FLUSH_MS);
  };

  const finish = (assistantId: string, patch: Partial<Omit<StudioMessage, "id" | "role">>) => {
    cancelFlush();
    patchMessage(assistantId, { content: bufferRef.current, ...patch });
    setIsStreaming(false);
    abortRef.current = null;
    activeAssistantIdRef.current = null;
  };

  /**
   * One `/api/chat` round-trip (with the transient-quota retry), streaming text via `onDelta`.
   * `"continue"` sends only a signal: the server verifies the cut-off reply and writes the prompt.
   */
  const streamReply = async (
    apiMessages: readonly ApiMessage[] | "continue",
    project: StudioProjectPayload | null,
    controller: AbortController,
    onDelta: (text: string) => void,
  ): Promise<StreamOutcome> => {
    const send = () =>
      fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          ...(conversationIdRef.current ? { conversationId: conversationIdRef.current } : {}),
          model: modelId,
          ...(apiMessages === "continue" ? { continueBuild: true } : { messages: apiMessages }),
          locale,
          projectMode: true,
          ...(project ? { studioProject: project } : {}),
        }),
      });

    try {
      let res = await send();

      if (res.status === 503 && !controller.signal.aborted) {
        let peek: ApiErrorPayload = {};
        try {
          peek = (await res.clone().json()) as ApiErrorPayload;
        } catch {
          // Non-JSON error body.
        }
        if (peek.error === "QUOTA_UNAVAILABLE") {
          const retryAfter = Number(res.headers.get("Retry-After"));
          const waitMs = Math.min(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 1, 3) * 1000;
          await waitWithAbort(waitMs, controller.signal);
          if (controller.signal.aborted) return { kind: "aborted" };
          res = await send();
        }
      }

      if (!res.ok || !res.body) {
        let payload: ApiErrorPayload = {};
        try {
          payload = (await res.json()) as ApiErrorPayload;
        } catch {
          // Non-JSON error body.
        }
        if (controller.signal.aborted) return { kind: "aborted" };
        return {
          kind: "error",
          continueRefused: payload.error?.startsWith("STUDIO_CONTINUE_") ?? false,
          // A project over the edit limit would not fit in a fresh session either.
          contextLimit:
            payload.error !== "STUDIO_PROJECT_TOO_LARGE" &&
            isContextLimitError({
              status: res.status,
              code: payload.error,
              message: payload.message,
            }),
          message:
            res.status === 401 || payload.error === "UNAUTHORIZED"
              ? labels.errorSignIn
              : res.status === 429 && payload.error === "QUOTA_EXCEEDED"
                ? payload.message ?? labels.errorQuota
                : payload.message ?? labels.errorGeneric,
        };
      }

      let sawError: { message: string; code: string } | null = null;
      let sawDelta = false;
      for await (const event of parseChatSseStream(res.body, controller.signal)) {
        if (controller.signal.aborted) break;
        if (event.type === "meta") {
          conversationIdRef.current = event.conversationId;
        } else if (event.type === "delta") {
          sawDelta = true;
          onDelta(event.text);
        } else if (event.type === "error") {
          sawError = { message: event.message || labels.errorGeneric, code: event.code };
        } else if (event.type === "done") {
          break;
        }
      }

      if (controller.signal.aborted) return { kind: "aborted" };
      if (!sawError) return { kind: "ok" };
      return {
        kind: "error",
        message: sawError.message,
        // Only a failure before any output can be retried transparently.
        contextLimit: !sawDelta && isContextLimitError(sawError),
      };
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        return { kind: "aborted" };
      }
      return { kind: "error", message: labels.errorGeneric, contextLimit: false };
    }
  };

  /**
   * Silently continues a truncated build (up to `MAX_AUTO_CONTINUES` requests),
   * stitching each continuation into the message. `refusal` is the server's
   * explanation when this build can no longer be continued.
   */
  const autoContinue = async (
    assistantId: string,
    baseProject: StudioProjectPayload | null,
    controller: AbortController,
  ): Promise<{ readonly aborted: boolean; readonly refusal?: string }> => {
    for (let attempt = 0; attempt < MAX_AUTO_CONTINUES; attempt += 1) {
      const raw = bufferRef.current;
      const project = extractStudioProject(raw);
      if (!project || !isCodeTruncated(raw, project.html)) return { aborted: false };

      setCompleting(true);
      const prose = stripStudioCode(raw);
      const previousCode = project.html;
      let continuation = "";
      const outcome = await streamReply(
        "continue",
        baseProject,
        controller,
        (text) => {
          continuation += text;
          bufferRef.current = composeStudioReply(
            prose,
            stitchContinuedCode(previousCode, continuation),
            false,
          );
          scheduleFlush(assistantId);
        },
      );
      if (outcome.kind === "aborted") return { aborted: true };
      if (outcome.kind === "error" && outcome.continueRefused) {
        return { aborted: false, refusal: outcome.message };
      }

      const stitched = stitchContinuedCode(previousCode, continuation);
      const closed = !isCodeTruncated(composeStudioReply("", stitched, false), stitched);
      bufferRef.current = composeStudioReply(
        prose,
        stitched,
        closed,
        continuationTrailingProse(continuation),
      );
      cancelFlush();
      patchMessage(assistantId, { content: bufferRef.current });
      // Transport error or no progress: stop retrying; the user gets the button.
      if (outcome.kind === "error" || stitched === previousCode) break;
    }
    return { aborted: false };
  };

  /** Finishes a build: completes it if truncated, then snapshots the final version. */
  const settleBuild = async (
    assistantId: string,
    prompt: string,
    baseProject: StudioProjectPayload | null,
    controller: AbortController,
  ) => {
    // A snippet can never replace a project, so it is not worth continuing either.
    const isSnippet = baseProject !== null && findDocumentStart(bufferRef.current) < 0;
    let refusal: string | undefined;
    if (!isSnippet) {
      try {
        const result = await autoContinue(assistantId, baseProject, controller);
        if (result.aborted) return;
        refusal = result.refusal;
      } finally {
        setCompleting(false);
      }
    }

    const raw = bufferRef.current;
    const project = extractStudioProject(raw);
    const truncated = Boolean(project && isCodeTruncated(raw, project.html));
    if (project && truncated && refusal) {
      setPendingContinue(null);
      finish(assistantId, { status: "error", errorMessage: refusal });
      return;
    }
    if (project && baseProject && (isSnippet || (!truncated && !isCompleteProjectReply(raw)))) {
      // Never let a snippet or cut-off reply replace a valid project.
      setPendingContinue(null);
      finish(assistantId, { status: "error", errorMessage: labels.errorIncompleteEdit });
      return;
    }
    if (project && !truncated) {
      const code = project.html;
      const finalMessages = messagesRef.current.map((m) =>
        m.id === assistantId ? { ...m, content: raw, status: "done" as const } : m,
      );
      const base = createVersion(versionsRef.current, { id: assistantId, prompt, code });
      const version: StudioVersion = {
        ...base,
        promptSummary: toPromptSummary(prompt) || base.promptSummary,
        sessionNumber: sessionRef.current.sessionNumber,
        timeline: serializeVersionTimeline(
          finalMessages,
          [...versionsRef.current, base],
          assistantId,
        ),
      };
      setVersions((prev) => [...prev.filter((v) => v.id !== version.id), version]);
      setActiveVersionId(null);
      setPendingContinue(null);
      queueVersionSave(version);
    } else {
      setPendingContinue(truncated ? { assistantId, prompt, project: baseProject } : null);
    }

    finish(assistantId, { status: "done" });
    if (project) setMobileTab("preview");
  };

  const sendPrompt = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || isStreaming) return;

    const userMessage: ChatTurn = {
      id: createId(),
      role: "user",
      content: clampText(prompt, MESSAGE_CHAR_BUDGET),
      status: "done",
    };
    const assistantId = createId();
    // Follow-ups branch from the version being viewed (single full-code payload).
    const baseVersion = resolveViewedVersion(versions, activeVersionId);
    // A Memory Refresh checkpoint inside the current session slices the
    // context: only its snapshot + summary and the turns after it are sent.
    const checkpointIndex = findLastCheckpointIndex(messages);
    const activeCheckpoint =
      checkpointIndex >= session.segmentStartIndex ? messages[checkpointIndex]?.checkpoint ?? null : null;
    const snapshot = activeCheckpoint ? resolveCheckpointVersion(activeCheckpoint, versions) : null;
    // Only the current session's turns (plus its carried brief) are replayed.
    const segment = chatTurns(
      messages.slice(activeCheckpoint ? checkpointIndex + 1 : session.segmentStartIndex),
    );
    const sessionHistory = activeCheckpoint
      ? buildCheckpointHistory({
          checkpoint: {
            ...activeCheckpoint,
            versionId: snapshot?.id ?? activeCheckpoint.versionId,
            versionNumber: snapshot?.versionNumber ?? activeCheckpoint.versionNumber,
          },
          code: snapshot?.code ?? null,
          postTurns: [...segment, userMessage],
          baseMessageId: baseVersion?.id ?? null,
        })
      : prependBrief(
          buildApiHistory([...segment, userMessage], baseVersion?.id ?? null),
          session.brief,
        );
    const handoffReason = decideHandoff({
      hasVersion: baseVersion !== null,
      handoffQueued: session.handoffQueued,
      baseInSegment:
        baseVersion !== null &&
        (segment.some((m) => m.id === baseVersion.id) || snapshot?.id === baseVersion.id),
      segmentTurnCount: segment.filter((m) => m.role === "user").length,
      // Project code has its own budget, so only prose counts toward a handoff.
      estimatedHistoryChars: estimateHistoryChars(
        sessionHistory.map((m) =>
          m.role === "assistant" ? { ...m, content: stripStudioCode(m.content) } : m,
        ),
      ),
    });
    const project = baseVersion
      ? buildProjectPayload(
          baseVersion,
          activeCheckpoint?.summary ||
            buildAutoSummary(chatTurns(messages).filter((m) => m.status !== "error")),
        )
      : null;
    const latestVersion = versions[versions.length - 1];
    const branchContext =
      baseVersion && latestVersion && baseVersion.id !== latestVersion.id
        ? restoreVersionContext(versions, baseVersion.id, session.sessionNumber)
        : null;
    // Branching from an older version hands off with that version's own history.
    const timeline =
      branchContext && branchContext.timeline.length > 0
        ? timelineUserTurns(branchContext.timeline)
        : chatTurns(messages).filter((m) => m.status !== "error");

    /** Starts the next session: fresh conversation, divider, compact payload. */
    const handOff = (from: StudioSessionState, base: StudioVersion): ApiMessage[] => {
      const plan = planHandoff({
        state: from,
        timeline,
        baseVersion: base,
        nextPrompt: prompt,
        segmentStartIndex: messages.length,
      });
      conversationIdRef.current = null;
      sessionRef.current = plan.state;
      setSession(plan.state);
      const divider: StudioMessage = {
        id: createId(),
        role: "handoff",
        content: "",
        status: "done",
        handoff: plan.marker,
      };
      setMessages((prev) => {
        const at = prev.findIndex((m) => m.id === userMessage.id);
        return at < 0 ? [...prev, divider] : [...prev.slice(0, at), divider, ...prev.slice(at)];
      });
      return plan.payload;
    };

    setMessages((prev) => [
      ...prev,
      userMessage,
      { id: assistantId, role: "assistant", content: "", status: "streaming" },
    ]);
    const history =
      handoffReason !== "none" && baseVersion ? handOff(session, baseVersion) : sessionHistory;
    setDraft("");
    setIsStreaming(true);
    setPendingContinue(null);
    bufferRef.current = "";

    const controller = new AbortController();
    abortRef.current = controller;
    activeAssistantIdRef.current = assistantId;

    const onDelta = (text: string) => {
      bufferRef.current += text;
      scheduleFlush(assistantId);
    };
    let outcome = await streamReply(history, project, controller, onDelta);
    // Reactive fallback: a context/payload limit on a normal follow-up hands off once.
    if (
      outcome.kind === "error" &&
      outcome.contextLimit &&
      handoffReason === "none" &&
      baseVersion
    ) {
      cancelFlush();
      bufferRef.current = "";
      patchMessage(assistantId, { content: "" });
      outcome = await streamReply(handOff(session, baseVersion), project, controller, onDelta);
    }
    if (outcome.kind === "aborted") return;
    if (outcome.kind === "error") {
      finish(assistantId, { status: "error", errorMessage: outcome.message });
      return;
    }
    await settleBuild(assistantId, prompt, project, controller);
  };

  /** 1-click "Continue Building" for a build still truncated after auto-continues. */
  const continueBuild = async () => {
    const pending = pendingContinue;
    if (!pending || isStreaming) return;
    const target = messages.find((m) => m.id === pending.assistantId);
    if (!target) return;

    setPendingContinue(null);
    setIsStreaming(true);
    bufferRef.current = target.content;
    patchMessage(pending.assistantId, { status: "streaming" });

    const controller = new AbortController();
    abortRef.current = controller;
    activeAssistantIdRef.current = pending.assistantId;
    await settleBuild(pending.assistantId, pending.prompt, pending.project, controller);
  };

  const stop = () => {
    const controller = abortRef.current;
    if (!controller) return;
    controller.abort();
    setCompleting(false);
    const assistantId = activeAssistantIdRef.current;
    if (assistantId) finish(assistantId, { status: "stopped" });
    else setIsStreaming(false);
  };

  const resetProject = () => {
    epochRef.current += 1;
    saveQueueRef.current?.discard();
    setPendingNav(null);
    setFlushingNav(false);
    attachProject(null);
    setSaveState(historyUnavailableRef.current ? "unavailable" : "idle");
    setLoadError(false);
    abortRef.current?.abort();
    abortRef.current = null;
    activeAssistantIdRef.current = null;
    cancelFlush();
    bufferRef.current = "";
    conversationIdRef.current = null;
    messagesRef.current = [];
    versionsRef.current = [];
    sessionRef.current = INITIAL_SESSION_STATE;
    setMessages([]);
    setIsStreaming(false);
    setDraft("");
    setVersions([]);
    setActiveVersionId(null);
    setPendingContinue(null);
    setCompleting(false);
    setSession(INITIAL_SESSION_STATE);
    setMobileTab("chat");
    setMemoryDialogOpen(false);
    setSuggestionDismissedAt(null);
  };

  const executeNewProject = () => {
    resetProject();
    void refreshProjects();
  };

  /** Loads a cloud project at its latest version and lets the user keep iterating. */
  const executeOpenProject = async (id: string) => {
    setDrawerOpen(false);
    resetProject();
    const epoch = epochRef.current;
    setLoadingProject(true);
    const res = await getProject(id);
    if (epoch !== epochRef.current) return;
    setLoadingProject(false);
    if (!res.ok) {
      if (res.kind === "unavailable") {
        markHistoryUnavailable();
      } else {
        setLoadError(true);
        if (res.kind === "not_found") void refreshProjects();
      }
      writeProjectIdToUrl(null);
      return;
    }
    const restored = restoreProject(res.data.project, res.data.versions, createId);
    const restoredMessages = restored.messages as StudioMessage[];
    conversationIdRef.current = restored.conversationId;
    messagesRef.current = restoredMessages;
    versionsRef.current = restored.versions;
    sessionRef.current = restored.session;
    setMessages(restoredMessages);
    setVersions(restored.versions);
    setSession(restored.session);
    if (isAllowedModelId(res.data.project.model)) setModelId(res.data.project.model);
    attachProject(id);
    setSaveState("saved");
    upsertProjectSummary(res.data.project);
    if (restored.versions.length > 0) setMobileTab("preview");
  };

  const runNavigation = (nav: PendingNavigation) => {
    if (nav.kind === "new") executeNewProject();
    else void executeOpenProject(nav.projectId);
  };

  /**
   * Guards New Project and project switching against dropping pending saves:
   * awaits/flushes in-flight saves first; if saving fails, warns the user so
   * unsaved versions are never silently lost.
   */
  const guardNavigation = async (nav: PendingNavigation) => {
    if (flushingNav) return;
    if (nav.kind === "open" && nav.projectId === projectIdRef.current && hasStarted && !loadingProject) {
      setDrawerOpen(false);
      return;
    }
    setDrawerOpen(false);

    const queue = saveQueueRef.current;
    if (!queue || !queue.hasPending()) {
      setPendingNav(null);
      runNavigation(nav);
      return;
    }
    if (saveState === "error") {
      setPendingNav(nav);
      return;
    }

    setFlushingNav(true);
    const flushed = await queue.flush();
    setFlushingNav(false);
    if (flushed) {
      setPendingNav(null);
      runNavigation(nav);
    } else {
      setPendingNav(nav);
    }
  };

  const startNewProject = () => {
    void guardNavigation({ kind: "new" });
  };

  const openProject = (id: string) => {
    void guardNavigation({ kind: "open", projectId: id });
  };

  const retryPendingNavigation = async () => {
    const nav = pendingNav;
    if (!nav || flushingNav) return;
    setFlushingNav(true);
    const flushed = await getSaveQueue().flush({ forceRetry: true });
    setFlushingNav(false);
    if (flushed) {
      setPendingNav(null);
      runNavigation(nav);
    }
  };

  const discardPendingNavigation = () => {
    const nav = pendingNav;
    if (!nav || flushingNav) return;
    setPendingNav(null);
    runNavigation(nav);
  };

  const renameProject = async (id: string, title: string): Promise<boolean> => {
    const res = await updateProject(id, { title });
    if (!res.ok) {
      if (res.kind === "unavailable") markHistoryUnavailable();
      return false;
    }
    upsertProjectSummary(res.data.project);
    return true;
  };

  const removeProject = async (id: string): Promise<boolean> => {
    const res = await deleteProject(id);
    if (!res.ok && res.kind !== "not_found") {
      if (res.kind === "unavailable") markHistoryUnavailable();
      return false;
    }
    setProjects((prev) => prev.filter((p) => p.id !== id));
    if (projectIdRef.current === id) resetProject();
    return true;
  };

  const openDrawer = () => {
    setDrawerOpen(true);
    void refreshProjects();
  };

  // Initial load: recent projects for the Launchpad, and `?project=<id>` resume.
  const initialLoadRef = useRef(false);
  useEffect(() => {
    if (initialLoadRef.current) return;
    initialLoadRef.current = true;
    const id = readProjectIdFromUrl();
    queueMicrotask(() => {
      void refreshProjects();
      if (id) void executeOpenProject(id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const latestProject = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (!m || m.role !== "assistant") continue;
      const project = extractStudioProject(m.content);
      if (project) return project;
    }
    return null;
  }, [messages]);

  const latestVersion = versions[versions.length - 1] ?? null;
  const viewedVersion = resolveViewedVersion(versions, activeVersionId);
  const viewingOlder =
    viewedVersion !== null && latestVersion !== null && viewedVersion.id !== latestVersion.id;
  const activeSessionNumber =
    (viewingOlder && viewedVersion?.sessionNumber) || session.sessionNumber;
  // Streaming code wins; otherwise the viewed snapshot, so an unfinished or failed
  // edit never replaces the last valid preview.
  const showLive = isStreaming || !viewedVersion;
  const stageHtml = showLive ? latestProject?.html ?? null : viewedVersion.code;

  const filename = useMemo(() => {
    const firstPrompt = messages.find((m) => m.role === "user")?.content;
    const title = stageHtml ? readStudioTitle(stageHtml) : null;
    return toSafeHtmlFilename(title ?? firstPrompt?.slice(0, 48));
  }, [stageHtml, messages]);

  // Memory Refresh: suggestion + checkpoint creation (never touches code/preview).
  const memoryBoundary = activeBoundaryIndex(messages, session.segmentStartIndex);
  const memoryStats = useMemo(() => {
    if (isStreaming) return { turnCount: 0, estimatedChars: 0 };
    // Prose only: the latest code is sent once regardless of history length.
    const since = chatTurns(messages.slice(Math.max(0, memoryBoundary)));
    return {
      turnCount: countTurnsSinceBoundary(messages, session.segmentStartIndex),
      estimatedChars: since.reduce(
        (sum, m) => sum + (m.role === "user" ? m.content : stripStudioCode(m.content)).length,
        0,
      ),
    };
  }, [isStreaming, messages, memoryBoundary, session.segmentStartIndex]);
  const canRefreshMemory = !isStreaming && viewedVersion !== null;
  const suggestMemoryRefresh =
    canRefreshMemory &&
    suggestionDismissedAt !== memoryBoundary &&
    shouldSuggestMemoryRefresh(memoryStats);

  const openMemoryDialog = () => {
    if (canRefreshMemory) setMemoryDialogOpen(true);
  };
  const closeMemoryDialog = useCallback(() => setMemoryDialogOpen(false), []);

  /** Saves the checkpoint in the project timeline (after any pending version save). */
  const persistCheckpointTimeline = async () => {
    if (historyUnavailableRef.current) return;
    const epoch = epochRef.current;
    const queue = saveQueueRef.current;
    if (queue?.hasPending() && !(await queue.flush())) return;
    const pid = projectIdRef.current;
    if (epoch !== epochRef.current || !pid || historyUnavailableRef.current) return;
    const res = await updateProject(pid, {
      timeline: serializeTimeline(messagesRef.current, versionsRef.current),
    });
    if (epoch !== epochRef.current) return;
    if (res.ok) upsertProjectSummary(res.data.project);
    else if (res.kind === "unavailable") markHistoryUnavailable();
  };

  const confirmMemoryRefresh = (rawSummary: string) => {
    setMemoryDialogOpen(false);
    const base = resolveViewedVersion(versionsRef.current, activeVersionId);
    if (isStreaming || !base) return;
    const summary =
      normalizeCheckpointSummary(rawSummary) || buildAutoSummary(chatTurns(messagesRef.current));
    const marker: StudioMessage = {
      id: createId(),
      role: "checkpoint",
      content: "",
      status: "done",
      checkpoint: { versionId: base.id, versionNumber: base.versionNumber, summary },
    };
    const next = [...messagesRef.current, marker];
    messagesRef.current = next;
    setMessages(next);
    void persistCheckpointTimeline();
  };

  const selectVersion = (id: string) => {
    if (isStreaming) return;
    setActiveVersionId(id === versions[versions.length - 1]?.id ? null : id);
  };

  const onFollowUpKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendPrompt(draft);
    }
  };

  return (
    <div className="dark flex h-dvh min-h-0 flex-col overflow-hidden bg-[#050608] text-white antialiased">
      {/* Header */}
      <header className="relative z-20 flex h-14 shrink-0 items-center justify-between gap-2 overflow-x-hidden border-b border-white/[0.06] bg-[#050608]/80 px-3 backdrop-blur-xl sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/"
            aria-label={labels.backToChat}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
          >
            <ArrowLeft className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
            <span className="hidden sm:inline">{labels.backToChat}</span>
          </Link>
          <span className="h-5 w-px shrink-0 bg-white/10" aria-hidden="true" />
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-600 shadow-[0_0_18px_-2px_rgba(139,92,246,0.7)]">
              <Hammer className="size-3.5 text-white" aria-hidden="true" />
            </span>
            <span
              className={cn(
                "truncate text-sm font-semibold",
                locale !== "ar" && "tracking-tight",
              )}
            >
              {labels.title}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <SaveIndicator state={saveState} labels={labels} onRetry={retrySave} />
          <button
            type="button"
            onClick={openDrawer}
            aria-label={labels.myProjects}
            title={labels.myProjects}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-white/55 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
          >
            <FolderOpen className="size-4 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">{labels.myProjects}</span>
          </button>
          <button
            type="button"
            onClick={toggleLocale}
            aria-label={t.switchLanguageLabel}
            title={t.switchLanguageLabel}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-white/55 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
          >
            <Languages className="size-4 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">{t.switchLanguageLabel}</span>
          </button>
          {hasStarted ? (
            <MemoryRefreshButton
              labels={labels}
              disabled={!canRefreshMemory}
              highlighted={suggestMemoryRefresh}
              onClick={openMemoryDialog}
            />
          ) : null}
          {hasStarted ? (
            <button
              type="button"
              onClick={startNewProject}
              disabled={flushingNav}
              aria-label={labels.newProject}
              title={labels.newProject}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/[0.08] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
            >
              {flushingNav ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="size-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{labels.newProject}</span>
            </button>
          ) : null}
        </div>
      </header>

      {pendingNav ? (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100 sm:px-4"
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <TriangleAlert className="size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
            <span className="min-w-0">{labels.unsavedPrompt}</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={flushingNav}
              onClick={() => void retryPendingNavigation()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-400/20 px-2.5 text-xs font-medium text-amber-50 hover:bg-amber-400/30 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60"
            >
              {flushingNav ? <Loader2 className="size-3 animate-spin" aria-hidden="true" /> : null}
              {labels.saveRetry}
            </button>
            <button
              type="button"
              disabled={flushingNav}
              onClick={discardPendingNavigation}
              className="inline-flex h-8 items-center rounded-lg border border-rose-400/30 bg-rose-500/15 px-2.5 text-xs font-medium text-rose-100 hover:bg-rose-500/25 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/60"
            >
              {labels.unsavedDiscard}
            </button>
            <button
              type="button"
              disabled={flushingNav}
              onClick={() => setPendingNav(null)}
              className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs text-white/70 hover:bg-white/[0.08] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              {labels.projectsCancel}
            </button>
          </div>
        </div>
      ) : null}

      <MemoryRefreshDialog
        open={memoryDialogOpen && canRefreshMemory}
        labels={labels}
        versionNumber={viewedVersion?.versionNumber ?? 0}
        defaultSummary={memoryDialogOpen ? buildAutoSummary(chatTurns(messages)) : ""}
        onConfirm={confirmMemoryRefresh}
        onCancel={closeMemoryDialog}
      />

      <StudioProjectsDrawer
        open={drawerOpen}
        labels={labels}
        locale={locale}
        projects={projects}
        loading={projectsLoading}
        unavailable={historyUnavailable}
        currentProjectId={projectId}
        onClose={closeDrawer}
        onOpenProject={openProject}
        onRename={renameProject}
        onDelete={removeProject}
      />

      <main id="main-content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
      {loadingProject ? (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-xs text-white/50" aria-live="polite">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {labels.loadingProject}
        </div>
      ) : !hasStarted ? (
        <>
          {loadError ? (
            <p role="alert" className="mx-auto mt-3 rounded-lg border border-rose-400/20 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
              {labels.projectLoadFailed}
            </p>
          ) : null}
          <StudioLaunchpad
            labels={labels}
            locale={locale}
            modelId={modelId}
            onModelChange={setModelId}
            onSubmit={(prompt) => void sendPrompt(prompt)}
            recentProjects={projects}
            onOpenProject={openProject}
            onOpenAllProjects={openDrawer}
          />
        </>
      ) : (
        <div className="studio-enter flex min-h-0 flex-1 flex-col">
          {/* Mobile segmented switcher */}
          <div className="flex shrink-0 justify-center border-b border-white/[0.06] px-3 py-2 lg:hidden">
            <div
              role="tablist"
              aria-label={`${labels.tabChat} / ${labels.tabPreview}`}
              className="grid w-full max-w-xs grid-cols-2 gap-0.5 rounded-xl border border-white/[0.07] bg-white/[0.03] p-0.5"
            >
              {(
                [
                  { key: "chat", label: labels.tabChat, Icon: MessageSquare },
                  { key: "preview", label: labels.tabPreview, Icon: Eye },
                ] as const
              ).map(({ key, label, Icon }) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === key}
                  onClick={() => setMobileTab(key)}
                  className={cn(
                    "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors",
                    mobileTab === key ? "bg-white/[0.1] text-white" : "text-white/50 hover:text-white/80",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  {label}
                  {key === "preview" && isStreaming ? (
                    <span className="size-1.5 animate-pulse rounded-full bg-violet-400" />
                  ) : null}
                </button>
              ))}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 gap-3 p-0 lg:p-3">
            {/* Agent pane */}
            <section
              aria-label={labels.agent}
              className={cn(
                "min-h-0 w-full flex-col lg:flex lg:w-[400px] lg:shrink-0 lg:rounded-2xl lg:border lg:border-white/[0.07] lg:bg-[#0a0b0f]",
                mobileTab === "chat" ? "flex" : "hidden",
              )}
            >
              <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-4">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-white/45">
                  <MessageSquare className="size-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {formatSessionLabel(labels.sessionLabel, activeSessionNumber)}
                  </span>
                  {viewedVersion ? (
                    <span
                      dir="ltr"
                      className={cn(
                        "shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold",
                        viewingOlder
                          ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/30"
                          : "bg-violet-500/15 text-violet-200",
                      )}
                    >
                      v{viewedVersion.versionNumber}
                    </span>
                  ) : null}
                </div>
              </div>
              {viewingOlder && viewedVersion && latestVersion ? (
                <div
                  role="status"
                  className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-400/20 bg-amber-500/[0.08] px-4 py-1.5 text-[11px] text-amber-100/90"
                >
                  <span className="min-w-0 flex-1">
                    {labels.viewingVersion.replace(
                      "{version}",
                      `v${viewedVersion.versionNumber} (${formatSessionLabel(labels.sessionLabel, activeSessionNumber)})`,
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() => selectVersion(latestVersion.id)}
                    className="inline-flex h-7 shrink-0 items-center rounded-md border border-amber-300/30 bg-amber-400/15 px-2 text-[11px] font-medium text-amber-100 transition-colors hover:bg-amber-400/25 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60"
                  >
                    {labels.backToLatest.replace("{version}", `v${latestVersion.versionNumber}`)}
                  </button>
                </div>
              ) : null}
              {suggestMemoryRefresh ? (
                <MemoryRefreshSuggestion
                  labels={labels}
                  onRefresh={openMemoryDialog}
                  onDismiss={() => setSuggestionDismissedAt(memoryBoundary)}
                />
              ) : null}
              <div ref={transcriptRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5">
                {messages.map((message) =>
                  message.role === "checkpoint" ? (
                    message.checkpoint ? (
                      <MemoryCheckpointDivider key={message.id} checkpoint={message.checkpoint} labels={labels} />
                    ) : null
                  ) : message.role === "handoff" ? (
                    message.handoff ? (
                      <HandoffDivider key={message.id} marker={message.handoff} labels={labels} />
                    ) : null
                  ) : message.role === "user" ? (
                    <div key={message.id} className="studio-enter flex justify-end">
                      <div className="max-w-[88%] space-y-1">
                        <p className="text-end text-[11px] font-medium text-white/50">{labels.you}</p>
                        <p
                          dir="auto"
                          className="whitespace-pre-wrap break-words rounded-2xl rounded-se-md bg-white/[0.07] px-3.5 py-2.5 text-[13px] leading-relaxed text-white/90 ring-1 ring-white/[0.06]"
                        >
                          {message.content}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <AssistantTurn
                      key={message.id}
                      message={message}
                      labels={labels}
                      version={versions.find((v) => v.id === message.id)}
                      selected={!showLive && viewedVersion?.id === message.id}
                      completing={completing}
                      canContinue={!isStreaming && pendingContinue?.assistantId === message.id}
                      onOpenPreview={() => {
                        if (!isStreaming && versions.some((v) => v.id === message.id)) {
                          selectVersion(message.id);
                        }
                        setMobileTab("preview");
                      }}
                      onContinue={() => void continueBuild()}
                    />
                  ),
                )}
              </div>

              {/* Follow-up composer */}
              <form
                className="shrink-0 border-t border-white/[0.06] p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendPrompt(draft);
                }}
              >
                {versions.length > 0 && !isStreaming ? (
                  <div
                    role="group"
                    aria-label={labels.quickRefineLabel}
                    className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1"
                  >
                    {labels.quickRefine.map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => void sendPrompt(chip.prompt)}
                        className="inline-flex h-7 shrink-0 items-center rounded-full border border-white/[0.09] bg-white/[0.04] px-3 text-[11px] font-medium text-white/65 transition-colors hover:border-violet-400/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-2 transition-colors focus-within:border-violet-400/40 focus-within:shadow-[0_0_24px_-8px_rgba(139,92,246,0.6)]">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onFollowUpKeyDown}
                    placeholder={labels.followUpPlaceholder}
                    aria-label={labels.followUpPlaceholder}
                    rows={2}
                    dir="auto"
                    className="block max-h-40 min-h-[52px] w-full resize-none bg-transparent px-1.5 py-1 text-base leading-relaxed sm:text-[13px] text-white placeholder:text-white/40 focus:outline-none"
                  />
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <StudioModelSelect
                      value={modelId}
                      onChange={setModelId}
                      label={labels.modelLabel}
                      disabled={isStreaming}
                    />
                    {isStreaming ? (
                      <button
                        type="button"
                        onClick={stop}
                        aria-label={labels.stop}
                        title={labels.stop}
                        className="inline-flex size-8 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
                      >
                        <Square className="size-3 fill-current" aria-hidden="true" />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!draft.trim()}
                        aria-label={labels.send}
                        title={labels.send}
                        className="inline-flex size-8 items-center justify-center rounded-full bg-white text-black transition-[opacity,transform] active:scale-95 disabled:opacity-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
                      >
                        <ArrowUp className="size-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </form>
            </section>

            {/* Artifact stage pane */}
            <section
              aria-label={labels.preview}
              className={cn(
                "min-h-0 min-w-0 flex-1 flex-col p-2 lg:flex lg:p-0",
                mobileTab === "preview" ? "flex" : "hidden",
              )}
            >
              <StudioArtifactStage
                labels={labels}
                html={stageHtml}
                isStreaming={isStreaming}
                filename={filename}
                versions={versions}
                viewedVersionId={viewedVersion?.id ?? null}
                onSelectVersion={selectVersion}
                onFixWithAI={(prompt) => void sendPrompt(prompt)}
              />
            </section>
          </div>
        </div>
      )}
      </main>
    </div>
  );
}
