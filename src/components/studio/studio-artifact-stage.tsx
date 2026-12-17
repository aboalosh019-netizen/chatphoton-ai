"use client";

import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCw,
  Smartphone,
  Sparkles,
  Tablet,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  buildFixPrompt,
  buildStandaloneViewerDocument,
  buildPreviewDocument,
  parsePreviewError,
  previewErrorKey,
  type StudioPreviewError,
} from "@/components/studio/studio-preview-bridge";
import { formatSessionLabel } from "@/components/studio/studio-handoff";
import { injectStudioDownloadLibs } from "@/components/studio/studio-libs";
import type { StudioVersion } from "@/components/studio/studio-versions";
import type { Dictionary } from "@/config/i18n";
import { cn } from "@/lib/utils";

type StageView = "preview" | "code";
type StageDevice = "desktop" | "tablet" | "mobile";

const DEVICE_WIDTHS: Record<StageDevice, string> = {
  desktop: "100%",
  tablet: "768px",
  mobile: "390px",
};

const NO_ERRORS: readonly StudioPreviewError[] = [];

/** Preview refresh cadence while code is still streaming (avoids iframe thrash). */
const STREAMING_PREVIEW_INTERVAL_MS = 1400;

interface StudioArtifactStageProps {
  readonly labels: Dictionary["studio"];
  /** Composed HTML document for the preview, or `null` when none exists yet. */
  readonly html: string | null;
  readonly isStreaming: boolean;
  readonly filename: string;
  readonly versions: readonly StudioVersion[];
  /** Version currently displayed (`null` when no version exists yet). */
  readonly viewedVersionId: string | null;
  readonly onSelectVersion: (id: string) => void;
  /** Sends the exact runtime error(s) to the agent. */
  readonly onFixWithAI: (prompt: string) => void;
}

/** Returns `value`, refreshed at most every `intervalMs` while `throttle` is on. */
function useThrottledValue<T>(value: T, throttle: boolean, intervalMs: number): T {
  const [throttled, setThrottled] = useState(value);
  const lastFlushRef = useRef(0);

  useEffect(() => {
    if (!throttle) return;
    const elapsed = Date.now() - lastFlushRef.current;
    const wait = Math.max(0, intervalMs - elapsed);
    const timer = window.setTimeout(() => {
      lastFlushRef.current = Date.now();
      setThrottled(value);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [value, throttle, intervalMs]);

  return throttle ? throttled : value;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function downloadHtml(html: string, filename: string) {
  // Public CDN tags only in the downloaded file; stored/displayed code is unchanged.
  const blob = new Blob([injectStudioDownloadLibs(html)], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Deferred revoke: some browsers start the download asynchronously.
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Opens `html` in a new tab via a Blob URL (revoked after a delay). */
function openInNewTab(html: string, title: string) {
  const viewer = buildStandaloneViewerDocument(html, title, window.location.origin);
  const blob = new Blob([viewer], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener,noreferrer");
  // Deferred revoke: the new tab needs time to load the blob.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function ToolbarButton({
  label,
  onClick,
  disabled,
  active,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly active?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-white/55 transition-[color,background-color,transform] duration-150 hover:bg-white/[0.07] hover:text-white active:scale-95 disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60",
        active && "bg-white/[0.09] text-white",
      )}
    >
      {children}
    </button>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  readonly value: T;
  readonly onChange: (next: T) => void;
  readonly options: readonly { value: T; label: string; icon: ReactNode; iconOnly?: boolean }[];
  readonly ariaLabel: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="flex shrink-0 items-center gap-0.5 rounded-lg border border-white/[0.06] bg-white/[0.03] p-0.5"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.label}
            title={option.label}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60",
              selected
                ? "bg-white/[0.1] text-white shadow-[0_1px_0_rgba(255,255,255,0.06)_inset]"
                : "text-white/50 hover:text-white/85",
            )}
          >
            {option.icon}
            {option.iconOnly ? null : <span className="hidden sm:inline">{option.label}</span>}
          </button>
        );
      })}
    </div>
  );
}

function NumberedCode({
  code,
  follow,
}: {
  readonly code: string;
  readonly follow: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lineCount = useMemo(() => Math.max(1, code.split("\n").length), [code]);
  const gutter = useMemo(
    () => Array.from({ length: lineCount }, (_, i) => String(i + 1)).join("\n"),
    [lineCount],
  );

  useEffect(() => {
    if (!follow) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [code, follow]);

  return (
    <div
      ref={scrollRef}
      dir="ltr"
      className="h-full overflow-auto bg-[#0a0b0f] font-mono text-[12.5px] leading-[1.65]"
    >
      <div className="flex min-w-max">
        <pre
          aria-hidden="true"
          className="sticky start-0 select-none border-e border-white/[0.05] bg-[#0a0b0f] px-3 py-4 text-end text-white/22"
        >
          {gutter}
        </pre>
        <pre className="px-4 py-4 text-white/80">
          <code>{code}</code>
        </pre>
      </div>
    </div>
  );
}

export function StudioArtifactStage({
  labels,
  html,
  isStreaming,
  filename,
  versions,
  viewedVersionId,
  onSelectVersion,
  onFixWithAI,
}: StudioArtifactStageProps) {
  const [view, setView] = useState<StageView>("preview");
  const [device, setDevice] = useState<StageDevice>("desktop");
  const [reloadKey, setReloadKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [overlayFullscreen, setOverlayFullscreen] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  // Errors are scoped to the exact preview document + reload; any change drops them.
  const [errorState, setErrorState] = useState<{
    doc: string;
    reload: number;
    list: StudioPreviewError[];
  }>({ doc: "", reload: 0, list: [] });
  const scopeRef = useRef({ doc: "", reload: 0, streaming: false });

  const previewHtml = useThrottledValue(
    html,
    isStreaming,
    STREAMING_PREVIEW_INTERVAL_MS,
  );
  const hasProject = Boolean(html && html.trim());
  // Catcher and local libs live ONLY in the preview document; Code/Copy use `html`.
  const previewSrcDoc = useMemo(
    () =>
      previewHtml
        ? buildPreviewDocument(
            previewHtml,
            typeof window === "undefined" ? "" : window.location.origin,
          )
        : "",
    [previewHtml],
  );
  const latestVersion = versions[versions.length - 1] ?? null;
  const latestVersionId = latestVersion?.id ?? null;
  const expanded = isFullscreen || overlayFullscreen;

  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!overlayFullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOverlayFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlayFullscreen]);

  useEffect(() => {
    scopeRef.current = { doc: previewSrcDoc, reload: reloadKey, streaming: isStreaming };
  }, [previewSrcDoc, reloadKey, isStreaming]);

  // Reset on new build, version switch or reload (srcDoc/reloadKey change).
  const runtimeErrors =
    !isStreaming && errorState.doc === previewSrcDoc && errorState.reload === reloadKey
      ? errorState.list
      : NO_ERRORS;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current?.contentWindow;
      if (!frame || event.source !== frame) return;
      const error = parsePreviewError(event.data);
      if (!error) return;
      const scope = scopeRef.current;
      if (scope.streaming) return;
      setErrorState((prev) => {
        const same = prev.doc === scope.doc && prev.reload === scope.reload;
        const list = same ? prev.list : [];
        const key = previewErrorKey(error);
        if (list.length >= 20 || list.some((e) => previewErrorKey(e) === key)) return prev;
        return { doc: scope.doc, reload: scope.reload, list: [...list, error] };
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(
    () => () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const toggleFullscreen = useCallback(() => {
    const node = stageRef.current;
    if (!node) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (overlayFullscreen) {
      setOverlayFullscreen(false);
      return;
    }
    if (typeof node.requestFullscreen === "function") {
      node.requestFullscreen().catch(() => setOverlayFullscreen(true));
    } else {
      setOverlayFullscreen(true);
    }
  }, [overlayFullscreen]);

  const handleCopy = useCallback(async () => {
    if (!html) return;
    const ok = await copyText(html);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
  }, [html]);

  const handleDownload = useCallback(() => {
    if (html) downloadHtml(html, filename);
  }, [html, filename]);

  const handleOpenInNewTab = useCallback(() => {
    if (html) openInNewTab(html, filename);
  }, [html, filename]);

  const handleFix = useCallback(() => {
    if (runtimeErrors.length === 0) return;
    const prompt = buildFixPrompt(labels.fixPromptIntro, runtimeErrors);
    setErrorState({ doc: "", reload: 0, list: [] });
    onFixWithAI(prompt);
  }, [labels.fixPromptIntro, onFixWithAI, runtimeErrors]);

  const viewedVersion = versions.find((v) => v.id === viewedVersionId) ?? null;
  const viewingOlder =
    viewedVersion !== null && latestVersionId !== null && viewedVersion.id !== latestVersionId;
  const deviceWidth = DEVICE_WIDTHS[device];
  const framed = device !== "desktop";

  return (
    <div
      ref={stageRef}
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden bg-[#08090c]",
        overlayFullscreen
          ? "fixed inset-0 z-50"
          : "rounded-2xl border border-white/[0.07] shadow-[0_30px_80px_-30px_rgba(0,0,0,0.8)]",
      )}
    >
      {/* Browser chrome */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.06] bg-[#0d0e13] px-3">
        <div className="hidden items-center gap-1.5 pe-1 md:flex" aria-hidden="true">
          <span className="size-2.5 rounded-full bg-[#ff5f57]/80" />
          <span className="size-2.5 rounded-full bg-[#febc2e]/80" />
          <span className="size-2.5 rounded-full bg-[#28c840]/80" />
        </div>

        <Segmented<StageView>
          value={view}
          onChange={setView}
          ariaLabel={`${labels.preview} / ${labels.code}`}
          options={[
            { value: "preview", label: labels.preview, icon: <Eye className="size-3.5" /> },
            { value: "code", label: labels.code, icon: <Code2 className="size-3.5" /> },
          ]}
        />

        <div
          dir="ltr"
          className="hidden h-8 min-w-0 flex-1 items-center gap-2 rounded-full border border-white/[0.08] bg-black/40 px-3.5 font-mono text-[11px] text-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] lg:flex"
        >
          <Lock className="size-3 shrink-0 text-emerald-400/70" aria-hidden="true" />
          <span className="truncate">
            <span className="bg-gradient-to-r from-cyan-300 to-violet-300 bg-clip-text text-transparent">studio://</span>
            {filename}
          </span>
          {isStreaming ? (
            <span className="ms-auto inline-flex size-1.5 shrink-0 animate-pulse rounded-full bg-violet-400" />
          ) : null}
        </div>
        <div className="flex-1 lg:hidden" />

        {view === "preview" ? (
          <Segmented<StageDevice>
            value={device}
            onChange={setDevice}
            ariaLabel={`${labels.desktop} / ${labels.tablet} / ${labels.mobile}`}
            options={[
              { value: "desktop", label: labels.desktop, icon: <Monitor className="size-3.5" />, iconOnly: true },
              { value: "tablet", label: labels.tablet, icon: <Tablet className="size-3.5" />, iconOnly: true },
              { value: "mobile", label: labels.mobile, icon: <Smartphone className="size-3.5" />, iconOnly: true },
            ]}
          />
        ) : null}

        <div className="flex shrink-0 items-center">
          <ToolbarButton
            label={labels.reload}
            onClick={() => setReloadKey((k) => k + 1)}
            disabled={!hasProject}
          >
            <RotateCw className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            label={copied ? labels.copied : labels.copy}
            onClick={() => void handleCopy()}
            disabled={!hasProject}
          >
            {copied ? (
              <Check className="size-3.5 text-emerald-400" />
            ) : (
              <Copy className="size-3.5" />
            )}
          </ToolbarButton>
          <ToolbarButton
            label={labels.download}
            onClick={handleDownload}
            disabled={!hasProject || isStreaming}
          >
            <Download className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            label={labels.openInNewTab}
            onClick={handleOpenInNewTab}
            disabled={!hasProject || isStreaming}
          >
            <ExternalLink className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            label={expanded ? labels.exitFullscreen : labels.fullscreen}
            onClick={toggleFullscreen}
            active={expanded}
          >
            {expanded ? (
              <Minimize2 className="size-3.5" />
            ) : (
              <Maximize2 className="size-3.5" />
            )}
          </ToolbarButton>
        </div>
      </div>

      {/* Version selector */}
      {versions.length > 0 ? (
        <div
          role="radiogroup"
          aria-label={labels.versions}
          className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.05] bg-[#0b0c10] px-3"
        >
          {versions.map((version) => {
            const selected = version.id === viewedVersionId;
            return (
              <button
                key={version.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={isStreaming}
                title={version.promptSummary}
                onClick={() => onSelectVersion(version.id)}
                className={cn(
                  "inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60",
                  selected ? "bg-violet-500/20 text-violet-100" : "text-white/45 hover:bg-white/[0.06] hover:text-white/80",
                )}
              >
                <span dir="ltr">v{version.versionNumber}</span>
                {version.id === latestVersionId ? (
                  <span className="rounded bg-emerald-500/15 px-1 text-[10px] font-semibold uppercase text-emerald-300">
                    {labels.latest}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {viewingOlder && viewedVersion && latestVersion ? (
        <div
          role="status"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-400/20 bg-amber-500/[0.08] px-3 py-1.5 text-[11px] text-amber-100/90"
        >
          <span className="min-w-0 flex-1">
            {labels.viewingVersion.replace(
              "{version}",
              viewedVersion.sessionNumber
                ? `v${viewedVersion.versionNumber} (${formatSessionLabel(labels.sessionLabel, viewedVersion.sessionNumber)})`
                : `v${viewedVersion.versionNumber}`,
            )}
          </span>
          <button
            type="button"
            disabled={isStreaming}
            onClick={() => onSelectVersion(latestVersion.id)}
            className="inline-flex h-7 shrink-0 items-center rounded-md border border-amber-300/30 bg-amber-400/15 px-2 text-[11px] font-medium text-amber-100 transition-colors hover:bg-amber-400/25 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60"
          >
            {labels.backToLatest.replace("{version}", `v${latestVersion.versionNumber}`)}
          </button>
        </div>
      ) : null}

      {/* Stage body */}
      <div className="relative min-h-0 flex-1">
        {!hasProject ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
            <div className="relative flex size-16 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03]">
              <div className="absolute inset-0 rounded-2xl bg-violet-500/10 blur-xl" aria-hidden="true" />
              <Sparkles
                className={cn("relative size-6 text-violet-300/80", isStreaming && "animate-pulse")}
              />
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-white/80">
                {isStreaming ? labels.buildingOverlay : labels.emptyStageTitle}
              </p>
              <p className="max-w-xs text-xs leading-relaxed text-white/40">
                {labels.emptyStageHint}
              </p>
            </div>
          </div>
        ) : view === "code" ? (
          <NumberedCode code={html ?? ""} follow={isStreaming} />
        ) : (
          <div
            className={cn(
              "flex h-full justify-center overflow-auto",
              framed && "bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.08),transparent_60%)] p-4 sm:p-6",
            )}
          >
            <div
              className={cn(
                "h-full max-w-full overflow-hidden bg-white transition-[width] duration-300 ease-out",
                framed &&
                  "rounded-[22px] border-[6px] border-[#1b1d24] shadow-[0_20px_60px_-20px_rgba(0,0,0,0.9)] ring-1 ring-white/[0.06]",
              )}
              style={{ width: deviceWidth }}
            >
              <iframe
                key={reloadKey}
                ref={iframeRef}
                title={labels.previewFrameTitle}
                srcDoc={previewSrcDoc}
                sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock"
                referrerPolicy="no-referrer"
                className="block size-full border-0 bg-white"
              />
            </div>
          </div>
        )}

        {!isStreaming && view === "preview" && runtimeErrors.length > 0 ? (
          <div className="absolute inset-x-0 bottom-0 flex justify-center p-3">
            <div
              role="alert"
              className="flex max-w-full items-center gap-2 rounded-xl border border-rose-400/25 bg-[#1a0d12]/90 py-1.5 ps-3 pe-1.5 text-xs text-rose-100 shadow-lg backdrop-blur-md"
            >
              <TriangleAlert className="size-3.5 shrink-0 text-rose-300" aria-hidden="true" />
              <span className="min-w-0 truncate" dir="auto" title={runtimeErrors.map((e) => e.message).join("\n")}>
                {runtimeErrors.length > 1
                  ? `${runtimeErrors.length} ${labels.runtimeErrors}`
                  : `${labels.runtimeError}: ${runtimeErrors[0]?.message ?? ""}`}
              </span>
              <button
                type="button"
                onClick={handleFix}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-rose-500/25 px-2.5 font-medium text-white transition-colors hover:bg-rose-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/60"
              >
                <Wrench className="size-3" aria-hidden="true" />
                {labels.fixWithAI}
              </button>
            </div>
          </div>
        ) : null}
        {isStreaming && hasProject ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-3">
            <div className="flex items-center gap-2 rounded-full border border-violet-400/25 bg-[#120f1f]/85 px-3.5 py-1.5 text-xs font-medium text-violet-100 shadow-[0_0_30px_-5px_rgba(139,92,246,0.55)] backdrop-blur-md">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-violet-400 opacity-70" />
                <span className="relative inline-flex size-2 rounded-full bg-violet-400" />
              </span>
              {labels.buildingOverlay}
            </div>
          </div>
        ) : null}
        {isStreaming && hasProject ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden"
          >
            <div className="h-full w-1/3 animate-[studio-scan_1.6s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-violet-400 to-transparent" />
          </div>
        ) : null}
      </div>
    </div>
  );
}
