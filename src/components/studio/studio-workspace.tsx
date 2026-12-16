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
  detectStudioPhase,
  extractStudioProject,
  readStudioTitle,
  stripStudioCode,
  toSafeHtmlFilename,
  type StudioPhase,
} from "@/components/studio/studio-code-extractor";
import {
  StudioLaunchpad,
  StudioModelSelect,
} from "@/components/studio/studio-launchpad";
import type { Dictionary } from "@/config/i18n";
import { findVerifiedModelById, type VerifiedModelId } from "@/config/models";
import { parseChatSseStream } from "@/lib/chat/sse";
import { cn } from "@/lib/utils";
import {
  MAX_CHAT_HISTORY_MESSAGES,
  MAX_CHAT_MESSAGE_CHARS,
  MAX_CHAT_TOTAL_CHARS,
} from "@/lib/validation/chat";

const STUDIO_DEFAULT_MODEL_ID: VerifiedModelId =
  findVerifiedModelById("nemotron-3-ultra-550b")?.id ?? "gemini-3.5-flash-lite";

/** UI flush cadence for streamed text (keeps re-renders off the per-token path). */
const STREAM_FLUSH_MS = 80;
const MESSAGE_CHAR_BUDGET = MAX_CHAT_MESSAGE_CHARS - 512;
const EARLIER_VERSION_NOTE = "(Earlier project version.)";

type MessageStatus = "streaming" | "done" | "stopped" | "error";

interface StudioMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly status: MessageStatus;
  readonly errorMessage?: string;
}

interface ApiMessage {
  readonly role: "user" | "assistant";
  readonly content: string;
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

function clampText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * Builds a request history that satisfies `chatRequestSchema`: only the latest
 * project keeps its full code (so iterations edit the current version), older
 * assistant turns are reduced to their prose, and the oldest turns are dropped
 * to stay within the per-request size limits.
 */
function buildApiHistory(messages: readonly StudioMessage[]): ApiMessage[] {
  const usable = messages.filter(
    (m) => m.content.trim().length > 0 && (m.role === "user" || m.status !== "error"),
  );

  let latestProjectIndex = -1;
  for (let i = usable.length - 1; i >= 0; i -= 1) {
    const candidate = usable[i];
    if (candidate?.role === "assistant" && extractStudioProject(candidate.content)) {
      latestProjectIndex = i;
      break;
    }
  }

  const mapped: ApiMessage[] = usable.map((m, index) => {
    if (m.role === "user") {
      return { role: "user", content: clampText(m.content, MESSAGE_CHAR_BUDGET) };
    }
    const prose = clampText(stripStudioCode(m.content), 2000);
    if (index !== latestProjectIndex) {
      return { role: "assistant", content: prose || EARLIER_VERSION_NOTE };
    }
    if (m.content.length <= MESSAGE_CHAR_BUDGET) {
      return { role: "assistant", content: m.content };
    }
    const project = extractStudioProject(m.content);
    const code = project?.html ?? "";
    const composed = `${prose}\n\n\`\`\`html\n${code}\n\`\`\``;
    return {
      role: "assistant",
      content: clampText(composed, MESSAGE_CHAR_BUDGET),
    };
  });

  let trimmed = mapped.slice(-MAX_CHAT_HISTORY_MESSAGES);
  const total = () => trimmed.reduce((sum, m) => sum + m.content.length, 0);
  while (trimmed.length > 1 && total() > MAX_CHAT_TOTAL_CHARS - 1024) {
    trimmed = trimmed.slice(1);
  }
  while (trimmed.length > 1 && trimmed[0]?.role !== "user") {
    trimmed = trimmed.slice(1);
  }
  return trimmed;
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
  onOpenPreview,
}: {
  readonly message: StudioMessage;
  readonly labels: Dictionary["studio"];
  readonly onOpenPreview: () => void;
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
            className="flex w-full items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 text-start transition-colors hover:border-white/15 hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-200">
              <FileCode2 className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-white/85">{labels.projectFile}</span>
              <span className="block text-[11px] text-white/40">
                HTML · {lineCount.toLocaleString()} {labels.lines}
              </span>
            </span>
            {streaming ? (
              <Loader2 className="size-3.5 animate-spin text-violet-300" aria-hidden="true" />
            ) : (
              <Eye className="size-3.5 text-white/40" aria-hidden="true" />
            )}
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

  const sendPrompt = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || isStreaming) return;

    const userMessage: StudioMessage = {
      id: createId(),
      role: "user",
      content: clampText(prompt, MESSAGE_CHAR_BUDGET),
      status: "done",
    };
    const assistantId = createId();
    const history = buildApiHistory([...messages, userMessage]);

    setMessages((prev) => [
      ...prev,
      userMessage,
      { id: assistantId, role: "assistant", content: "", status: "streaming" },
    ]);
    setDraft("");
    setIsStreaming(true);
    bufferRef.current = "";

    const controller = new AbortController();
    abortRef.current = controller;
    activeAssistantIdRef.current = assistantId;

    const send = () =>
      fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          ...(conversationIdRef.current ? { conversationId: conversationIdRef.current } : {}),
          model: modelId,
          messages: history,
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
          if (controller.signal.aborted) return;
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
        if (controller.signal.aborted) return;
        const errorMessage =
          res.status === 401 || payload.error === "UNAUTHORIZED"
            ? labels.errorSignIn
            : res.status === 429 && payload.error === "QUOTA_EXCEEDED"
              ? payload.message ?? labels.errorQuota
              : payload.message ?? labels.errorGeneric;
        finish(assistantId, { status: "error", errorMessage });
        return;
      }

      let sawError: string | null = null;
      for await (const event of parseChatSseStream(res.body, controller.signal)) {
        if (controller.signal.aborted) break;
        if (event.type === "meta") {
          conversationIdRef.current = event.conversationId;
        } else if (event.type === "delta") {
          bufferRef.current += event.text;
          scheduleFlush(assistantId);
        } else if (event.type === "error") {
          sawError = event.message || labels.errorGeneric;
        } else if (event.type === "done") {
          break;
        }
      }

      if (controller.signal.aborted) return;

      if (sawError) {
        finish(assistantId, { status: "error", errorMessage: sawError });
        return;
      }

      finish(assistantId, { status: "done" });
      if (extractStudioProject(bufferRef.current)) setMobileTab("preview");
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        return;
      }
      finish(assistantId, { status: "error", errorMessage: labels.errorGeneric });
    }
  };

  const stop = () => {
    const controller = abortRef.current;
    if (!controller) return;
    controller.abort();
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

  const filename = useMemo(() => {
    const firstPrompt = messages.find((m) => m.role === "user")?.content;
    const title = latestProject ? readStudioTitle(latestProject.html) : null;
    return toSafeHtmlFilename(title ?? firstPrompt?.slice(0, 48));
  }, [latestProject, messages]);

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
              <div ref={transcriptRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5">
                {messages.map((message) =>
                  message.role === "user" ? (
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
                      onOpenPreview={() => setMobileTab("preview")}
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
                html={latestProject?.html ?? null}
                isStreaming={isStreaming}
                filename={filename}
              />
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
