"use client";

import {
  ArrowLeft,
  ArrowUp,
  Check,
  FileCode2,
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
import type { Dictionary } from "@/config/i18n";
import { findVerifiedModelById, type VerifiedModelId } from "@/config/models";
import { parseChatSseStream } from "@/lib/chat/sse";
import { cn } from "@/lib/utils";
import {
  MESSAGE_CHAR_BUDGET,
  buildApiHistory,
  buildContinuationPrompt,
  clampText,
  createVersion,
  resolveViewedVersion,
  type ApiMessage,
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
  /** `handoff` is a timeline divider marking the start of a fresh session. */
  readonly role: "user" | "assistant" | "handoff";
  readonly content: string;
  readonly status: MessageStatus;
  readonly errorMessage?: string;
  readonly handoff?: HandoffMarker;
}

type ChatTurn = StudioMessage & { readonly role: "user" | "assistant" };

const chatTurns = (list: readonly StudioMessage[]): ChatTurn[] =>
  list.filter((m): m is ChatTurn => m.role !== "handoff");

type StreamOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "aborted" }
  | { readonly kind: "error"; readonly message: string; readonly contextLimit: boolean };

interface PendingContinue {
  readonly assistantId: string;
  readonly prompt: string;
}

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
                !current && !done && "border-white/[0.07] text-white/35",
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
                {version ? `v${version.versionNumber} · ` : ""}HTML · {lineCount.toLocaleString()}{" "}
                {lineCount === 1 ? labels.line : labels.lines}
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
          <p className="text-[11px] text-white/35">{labels.noCodeNotice}</p>
        ) : null}
      </div>
    </div>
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

  const conversationIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeAssistantIdRef = useRef<string | null>(null);
  const bufferRef = useRef("");
  const flushTimerRef = useRef<number | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);

  const hasStarted = messages.length > 0;

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (flushTimerRef.current) window.clearTimeout(flushTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    const node = transcriptRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages]);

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

  /** One `/api/chat` round-trip (with the transient-quota retry), streaming text via `onDelta`. */
  const streamReply = async (
    apiMessages: readonly ApiMessage[],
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
          messages: apiMessages,
          locale,
          projectMode: true,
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
          contextLimit: isContextLimitError({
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
   * stitching each continuation into the message. Returns `false` if aborted.
   */
  const autoContinue = async (
    assistantId: string,
    prompt: string,
    controller: AbortController,
  ): Promise<boolean> => {
    for (let attempt = 0; attempt < MAX_AUTO_CONTINUES; attempt += 1) {
      const raw = bufferRef.current;
      const project = extractStudioProject(raw);
      if (!project || !isCodeTruncated(raw, project.html)) return true;

      setCompleting(true);
      const prose = stripStudioCode(raw);
      const previousCode = project.html;
      let continuation = "";
      const outcome = await streamReply(
        [{ role: "user", content: buildContinuationPrompt(prompt, previousCode) }],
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
      if (outcome.kind === "aborted") return false;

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
    return true;
  };

  /** Finishes a build: completes it if truncated, then snapshots the final version. */
  const settleBuild = async (
    assistantId: string,
    prompt: string,
    controller: AbortController,
  ) => {
    try {
      const alive = await autoContinue(assistantId, prompt, controller);
      if (!alive) return;
    } finally {
      setCompleting(false);
    }

    const raw = bufferRef.current;
    const project = extractStudioProject(raw);
    const truncated = Boolean(project && isCodeTruncated(raw, project.html));
    if (project && !truncated) {
      const code = project.html;
      setVersions((prev) => [...prev, createVersion(prev, { id: assistantId, prompt, code })]);
      setActiveVersionId(null);
      setPendingContinue(null);
    } else {
      setPendingContinue(truncated ? { assistantId, prompt } : null);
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
    // Only the current session's turns (plus its carried brief) are replayed.
    const segment = chatTurns(messages.slice(session.segmentStartIndex));
    const sessionHistory = prependBrief(
      buildApiHistory([...segment, userMessage], baseVersion?.id ?? null),
      session.brief,
    );
    const handoffReason = decideHandoff({
      hasVersion: baseVersion !== null,
      handoffQueued: session.handoffQueued,
      baseInSegment: baseVersion !== null && segment.some((m) => m.id === baseVersion.id),
      segmentTurnCount: segment.filter((m) => m.role === "user").length,
      estimatedHistoryChars: estimateHistoryChars(sessionHistory),
    });
    const timeline = chatTurns(messages).filter((m) => m.status !== "error");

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
    let outcome = await streamReply(history, controller, onDelta);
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
      outcome = await streamReply(handOff(session, baseVersion), controller, onDelta);
    }
    if (outcome.kind === "aborted") return;
    if (outcome.kind === "error") {
      finish(assistantId, { status: "error", errorMessage: outcome.message });
      return;
    }
    await settleBuild(assistantId, prompt, controller);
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
    await settleBuild(pending.assistantId, pending.prompt, controller);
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
    abortRef.current?.abort();
    abortRef.current = null;
    activeAssistantIdRef.current = null;
    cancelFlush();
    bufferRef.current = "";
    conversationIdRef.current = null;
    setMessages([]);
    setIsStreaming(false);
    setDraft("");
    setVersions([]);
    setActiveVersionId(null);
    setPendingContinue(null);
    setCompleting(false);
    setSession(INITIAL_SESSION_STATE);
    setMobileTab("chat");
  };

  const latestProject = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (!m || m.role !== "assistant") continue;
      const project = extractStudioProject(m.content);
      if (project) return project;
    }
    return null;
  }, [messages]);

  const viewedVersion = resolveViewedVersion(versions, activeVersionId);
  // Live (streaming / unfinished) code wins; otherwise show the viewed snapshot.
  const showLive =
    isStreaming || !viewedVersion || (pendingContinue !== null && activeVersionId === null);
  const stageHtml = showLive ? latestProject?.html ?? null : viewedVersion.code;

  const filename = useMemo(() => {
    const firstPrompt = messages.find((m) => m.role === "user")?.content;
    const title = stageHtml ? readStudioTitle(stageHtml) : null;
    return toSafeHtmlFilename(title ?? firstPrompt?.slice(0, 48));
  }, [stageHtml, messages]);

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
      <header className="relative z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] bg-[#050608]/80 px-3 backdrop-blur-xl sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
          >
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
            <span className="hidden sm:inline">{labels.backToChat}</span>
          </Link>
          <span className="h-5 w-px bg-white/10" aria-hidden="true" />
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-600 shadow-[0_0_18px_-2px_rgba(139,92,246,0.7)]">
              <Hammer className="size-3.5 text-white" aria-hidden="true" />
            </span>
            <span className="truncate text-sm font-semibold tracking-tight">{labels.title}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleLocale}
            aria-label={t.switchLanguageLabel}
            title={t.switchLanguageLabel}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-white/55 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
          >
            <Languages className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">{t.switchLanguageLabel}</span>
          </button>
          {hasStarted ? (
            <button
              type="button"
              onClick={resetProject}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{labels.newProject}</span>
            </button>
          ) : null}
        </div>
      </header>

      {!hasStarted ? (
        <StudioLaunchpad
          labels={labels}
          locale={locale}
          modelId={modelId}
          onModelChange={setModelId}
          onSubmit={(prompt) => void sendPrompt(prompt)}
        />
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
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white/45">
                  <MessageSquare className="size-3" aria-hidden="true" />
                  {formatSessionLabel(labels.sessionLabel, session.sessionNumber)}
                </span>
                {versions.length >= 2 && !isStreaming ? (
                  <button
                    type="button"
                    onClick={() => setSession((s) => ({ ...s, handoffQueued: !s.handoffQueued }))}
                    aria-pressed={session.handoffQueued}
                    title={labels.freshMemoryHint}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60",
                      session.handoffQueued
                        ? "border-violet-400/40 bg-violet-500/20 text-violet-100"
                        : "border-white/[0.09] bg-white/[0.04] text-white/60 hover:border-violet-400/40 hover:text-white",
                    )}
                  >
                    <Sparkles className="size-3" aria-hidden="true" />
                    {session.handoffQueued ? labels.freshMemoryQueued : labels.freshMemory}
                  </button>
                ) : null}
              </div>
              <div ref={transcriptRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5">
                {messages.map((message) =>
                  message.role === "handoff" ? (
                    message.handoff ? (
                      <HandoffDivider key={message.id} marker={message.handoff} labels={labels} />
                    ) : null
                  ) : message.role === "user" ? (
                    <div key={message.id} className="studio-enter flex justify-end">
                      <div className="max-w-[88%] space-y-1">
                        <p className="text-end text-[11px] font-medium text-white/35">{labels.you}</p>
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
                    className="block max-h-40 min-h-[52px] w-full resize-none bg-transparent px-1.5 py-1 text-[13px] leading-relaxed text-white placeholder:text-white/30 focus:outline-none"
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
    </div>
  );
}
