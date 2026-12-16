"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ArtifactPreviewToolbar } from "@/components/chat/artifact-preview-toolbar";
import { useLocale } from "@/components/providers/locale-provider";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  AlertCircle,
  Check,
  ChevronUp,
  Copy,
  FileText,
  Loader2,
  Undo2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  buildArtifactKey,
  computeRepairDiffPreview,
  isProposalApplicable,
} from "@/lib/artifacts/repair-client";
import { cn } from "@/lib/utils";

interface ConsoleLogEntry {
  readonly level: "log" | "warn" | "error";
  readonly message: string;
  readonly timestamp: number;
}

interface Artifact {
  readonly code: string;
  readonly language: string;
  readonly messageId: string;
}

interface ArtifactPreviewPanelProps {
  readonly artifact: Artifact | null;
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly dir: "ltr" | "rtl";
}

const RESET_CSS = `
  *, *::before, *::after { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; padding: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.5; }
  img, video, canvas, svg { max-width: 100%; height: auto; display: block; }
  iframe { border: 0; }
`;

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' data: blob:; script-src 'self' https: 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' https: 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' https: data:; connect-src 'none';">`;

const CONSOLE_BRIDGE_SCRIPT = `
<script>
  (function() {
    const TOKEN = "cp-artifact-v2";
    let lastErrorTime = 0;
    let lastErrorMsg = "";
    function dedupeAndSend(level, args) {
      const now = Date.now();
      const msg = Array.isArray(args) ? args.join(" ") : String(args);
      if (level === "error" && now - lastErrorTime < 50 && msg === lastErrorMsg) return;
      lastErrorTime = now;
      lastErrorMsg = msg;
      send(level, args);
    }
    function safeStringify(obj) {
      try {
        if (obj === null) return "null";
        if (obj === undefined) return "undefined";
        if (typeof obj === "function") return obj.toString();
        if (typeof obj === "symbol") return obj.toString();
        if (obj instanceof Error) return obj.stack ?? obj.message;
        return JSON.stringify(obj, (key, value) => {
          if (typeof value === "bigint") return value.toString() + "n";
          if (value instanceof Error) return value.stack ?? value.message;
          return value;
        }, 2);
      } catch {
        return String(obj);
      }
    }
    function send(level, args) {
      try {
        window.parent.postMessage({ type: "cp:artifact:console", token: TOKEN, level, args: args.map(safeStringify) }, "*");
      } catch {}
    }
    const originalLog = console.log;
    const originalWarn = console.warn;
    const originalError = console.error;
    console.log = function(...args) { dedupeAndSend("log", args); originalLog.apply(console, args); };
    console.warn = function(...args) { dedupeAndSend("warn", args); originalWarn.apply(console, args); };
    console.error = function(...args) { dedupeAndSend("error", args); originalError.apply(console, args); };
    window.onerror = function(msg, src, line, col, err) {
      dedupeAndSend("error", [err?.stack ?? msg + " at " + src + ":" + line + ":" + col]);
      return false;
    };
    window.addEventListener("error", function(e) {
      dedupeAndSend("error", [e.error?.stack ?? e.message + " at " + e.filename + ":" + e.lineno + ":" + e.colno]);
    });
    window.addEventListener("unhandledrejection", function(e) {
      dedupeAndSend("error", [e.reason?.stack ?? String(e.reason)]);
    });
  })();
</script>
`;

function buildHtmlSrcDoc(code: string, isFullDocument: boolean): string {
  const injection = CSP_META + CONSOLE_BRIDGE_SCRIPT;
  if (isFullDocument) {
    const headEndMatch = code.match(/<\/head>/i);
    if (headEndMatch && headEndMatch.index !== undefined) {
      return code.slice(0, headEndMatch.index) + injection + code.slice(headEndMatch.index);
    }
    const headStartMatch = code.match(/<head[^>]*>/i);
    if (headStartMatch && headStartMatch.index !== undefined) {
      const insertAt = headStartMatch.index + headStartMatch[0].length;
      return code.slice(0, insertAt) + injection + code.slice(insertAt);
    }
    const htmlStartMatch = code.match(/<html[^>]*>/i);
    if (htmlStartMatch && htmlStartMatch.index !== undefined) {
      const insertAt = htmlStartMatch.index + htmlStartMatch[0].length;
      return code.slice(0, insertAt) + `<head>${injection}</head>` + code.slice(insertAt);
    }
    return `<!DOCTYPE html><html><head>${injection}</head><body>${code}</body></html>`;
  }
  return `<!DOCTYPE html><html><head>${injection}<style>${RESET_CSS}</style></head><body>${code}</body></html>`;
}

function buildSvgSrcDoc(code: string): string {
  const centeredSvg = `
    <div style="display:flex;align-items:center;justify-content:center;min-height:100vh;padding:1rem;">
      ${code.trim()}
    </div>
  `;
  return `<!DOCTYPE html><html><head>${CSP_META}${CONSOLE_BRIDGE_SCRIPT}<style>${RESET_CSS}body{background:transparent;}</style></head><body>${centeredSvg}</body></html>`;
}

function formatTimestamp(ts: number): string {
  const date = new Date(ts);
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes().toString().padStart(2, "0");
  const seconds = date.getSeconds().toString().padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

export function ArtifactPreviewPanel({
  artifact,
  isOpen,
  onClose,
  dir,
}: ArtifactPreviewPanelProps) {
  const { t } = useLocale();
  const {
    isStreaming,
    artifactRepair,
    fixArtifactWithAI,
    cancelArtifactRepair,
    discardArtifactRepair,
  } = useNexaWorkspace();
  const [isPreviewMode, setIsPreviewMode] = useState(true);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  const [reloadKey, setReloadKey] = useState(0);
  const [editedCode, setEditedCode] = useState("");
  const [previewCode, setPreviewCode] = useState("");
  const [isCodeDirty, setIsCodeDirty] = useState(false);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleLogEntry[]>([]);
  const [isConsoleOpen, setIsConsoleOpen] = useState(false);
  const desktopIframeRef = useRef<HTMLIFrameElement>(null);
  const mobileIframeRef = useRef<HTMLIFrameElement>(null);
  const originalCodeRef = useRef<string>("");
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const isSvg = artifact?.language.toLowerCase() === "svg";

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!artifact) return;
    originalCodeRef.current = artifact.code;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset form state when artifact changes
    setEditedCode(artifact.code);
    setPreviewCode(artifact.code);
    setIsCodeDirty(false);
    setConsoleLogs([]);
    setReloadKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only reset when messageId or code changes, not on artifact object recreation
  }, [artifact?.messageId, artifact?.code]);

  const srcDoc = useMemo(() => {
    if (!artifact) return "";
    if (isSvg) return buildSvgSrcDoc(previewCode);
    const code = previewCode;
    const isFullDoc = /<!doctype html/i.test(code) || /<html/i.test(code);
    return buildHtmlSrcDoc(code, isFullDoc);
  }, [artifact, isSvg, previewCode]);

  const handleToggleMode = useCallback(() => {
    setIsPreviewMode((prev) => {
      const next = !prev;
      if (!next && isPreviewMode) {
        setPreviewCode(editedCode);
        setReloadKey((k) => k + 1);
      }
      return next;
    });
  }, [editedCode, isPreviewMode]);

  const handleToggleViewport = useCallback(() => setIsMobileViewport((prev) => !prev), []);
  const handleReload = useCallback(() => {
    setPreviewCode(editedCode);
    setConsoleLogs([]);
    setReloadKey((k) => k + 1);
  }, [editedCode]);
  const handleDownload = useCallback(() => {
    if (!artifact || !editedCode) return;
    const extension = isSvg ? "svg" : "html";
    const blob = new Blob([editedCode], {
      type: isSvg ? "image/svg+xml;charset=utf-8" : "text/html;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const safeId =
      artifact.messageId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "artifact";
    const a = document.createElement("a");
    a.href = url;
    a.download = `chatphoton-${safeId}.${extension}`;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Defer revocation so browsers (Safari/Firefox) can start the download first.
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }, [artifact, editedCode, isSvg]);

  const handleToggleConsole = useCallback(() => setIsConsoleOpen((prev) => !prev), []);
  const handleClearConsole = useCallback(() => setConsoleLogs([]), []);

  const currentArtifactKey = useMemo(
    () => (artifact ? buildArtifactKey(artifact) : null),
    [artifact],
  );

  const isRepairForCurrentArtifact =
    currentArtifactKey !== null &&
    artifactRepair.artifactKey === currentArtifactKey;

  const isRepairing =
    isRepairForCurrentArtifact && artifactRepair.status === "loading";

  const activeProposal = useMemo(() => {
    if (
      !isRepairForCurrentArtifact ||
      artifactRepair.status !== "success" ||
      !artifactRepair.proposal
    ) {
      return null;
    }
    return isProposalApplicable(
      artifactRepair.proposal,
      currentArtifactKey,
      editedCode,
    )
      ? artifactRepair.proposal
      : null;
  }, [
    artifactRepair.proposal,
    artifactRepair.status,
    currentArtifactKey,
    editedCode,
    isRepairForCurrentArtifact,
  ]);

  const proposalDiff = useMemo(() => {
    if (!activeProposal) return null;
    return computeRepairDiffPreview(
      activeProposal.baseCode,
      activeProposal.repairedCode,
    );
  }, [activeProposal]);

  const handleCodeChange = useCallback(
    (next: string) => {
      setEditedCode(next);
      setIsCodeDirty(next !== originalCodeRef.current);
      if (artifactRepair.status !== "idle") {
        discardArtifactRepair();
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setPreviewCode(next);
          setReloadKey((k) => k + 1);
        }
      }, 400);
    },
    [artifactRepair.status, discardArtifactRepair],
  );

  const handleResetCode = useCallback(() => {
    setEditedCode(originalCodeRef.current);
    setPreviewCode(originalCodeRef.current);
    setIsCodeDirty(false);
    if (artifactRepair.status !== "idle") {
      discardArtifactRepair();
    }
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        setReloadKey((k) => k + 1);
      }
    }, 400);
  }, [artifactRepair.status, discardArtifactRepair]);

  const handleFixWithAI = useCallback(() => {
    if (!artifact || isRepairing) return;
    const errorMessages = consoleLogs
      .filter((log) => log.level === "error")
      .map((log) => log.message);
    if (errorMessages.length === 0) return;
    fixArtifactWithAI(artifact, errorMessages, editedCode);
  }, [artifact, consoleLogs, editedCode, fixArtifactWithAI, isRepairing]);

  const handleApplyProposal = useCallback(() => {
    if (!activeProposal) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setEditedCode(activeProposal.repairedCode);
    setPreviewCode(activeProposal.repairedCode);
    setIsCodeDirty(activeProposal.repairedCode !== originalCodeRef.current);
    setConsoleLogs([]);
    setReloadKey((k) => k + 1);
    discardArtifactRepair();
    toast.success(t.chat.artifactRepairAppliedToast);
  }, [activeProposal, discardArtifactRepair, t.chat.artifactRepairAppliedToast]);

  const handleDiscardProposal = useCallback(() => {
    discardArtifactRepair();
  }, [discardArtifactRepair]);

  const handleCopyLog = useCallback((message: string) => {
    navigator.clipboard.writeText(message).catch(() => {});
  }, []);

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      const desktopWin = desktopIframeRef.current?.contentWindow;
      const mobileWin = mobileIframeRef.current?.contentWindow;
      if (e.source !== desktopWin && e.source !== mobileWin) return;
      if (!e.data || e.data.type !== "cp:artifact:console" || e.data.token !== "cp-artifact-v2") return;
      const entry: ConsoleLogEntry = {
        level: e.data.level,
        message: Array.isArray(e.data.args) ? e.data.args.join(" ") : String(e.data.args),
        timestamp: Date.now(),
      };
      setConsoleLogs((prev) => {
        const next = [...prev, entry];
        return next.slice(-50);
      });
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const iframeStyle = useMemo(() => {
    if (isMobileViewport) {
      return {
        width: "375px",
        maxWidth: "100%",
        margin: "0 auto",
        border: "1px solid var(--border)",
        borderRadius: "0.75rem",
        boxShadow: "var(--elevation-3)",
      } as React.CSSProperties;
    }
    return { width: "100%", height: "100%", border: 0 } as React.CSSProperties;
  }, [isMobileViewport]);

  const errorCount = consoleLogs.filter((log) => log.level === "error").length;

  const repairPanel =
    isRepairForCurrentArtifact && artifactRepair.status !== "idle" ? (
      <div
        className="border-b border-border bg-muted/40 px-3 py-2 shrink-0 min-w-0 overflow-hidden"
        role="status"
        aria-live="polite"
      >
        {artifactRepair.status === "loading" && (
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="size-4 animate-spin text-accent-blue shrink-0" />
              <span className="text-xs font-medium text-foreground truncate">
                {t.chat.artifactRepairLoading}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={cancelArtifactRepair}
              className="h-7 px-2 text-xs shrink-0"
            >
              {t.chat.artifactRepairCancel}
            </Button>
          </div>
        )}

        {artifactRepair.status === "error" && (
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex items-start justify-between gap-2 min-w-0">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="size-4 text-destructive shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-destructive">
                    {t.chat.artifactRepairErrorTitle}
                  </p>
                  {artifactRepair.error && (
                    <p className="text-xs text-muted-foreground break-words mt-0.5">
                      {artifactRepair.error}
                    </p>
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={handleDiscardProposal}
                aria-label={t.chat.artifactRepairDismiss}
                className="size-6 rounded shrink-0"
              >
                <X className="size-3.5" />
              </Button>
            </div>
            {artifactRepair.canRetry && errorCount > 0 && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleFixWithAI}
                  disabled={isStreaming}
                  className="h-9 px-2.5 text-xs gap-1.5 sm:h-7"
                >
                  <Undo2 className="size-3" />
                  {t.chat.artifactRepairRetry}
                </Button>
              </div>
            )}
          </div>
        )}

        {activeProposal && proposalDiff && (
          <div className="flex flex-col gap-2 min-w-0 max-h-[38dvh] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="size-3.5 text-accent-blue shrink-0" />
                <span className="text-xs font-medium text-foreground truncate">
                  {t.chat.artifactRepairProposalTitle}
                </span>
                <span className="text-[11px] text-muted-foreground truncate">
                  ·{" "}
                  {t.chat.artifactRepairPatchesApplied.replace(
                    "{count}",
                    String(activeProposal.appliedCount),
                  )}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleDiscardProposal}
                  className="h-9 px-2.5 text-xs gap-1 sm:h-7"
                >
                  <X className="size-3" />
                  {t.chat.artifactRepairDiscard}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleApplyProposal}
                  className="h-9 px-2.5 text-xs gap-1 sm:h-7"
                >
                  <Check className="size-3" />
                  {t.chat.artifactRepairApply}
                </Button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowDiff((v) => !v)}
              aria-expanded={showDiff}
              className="text-xs text-accent-blue self-start underline-offset-2 hover:underline"
            >
              {showDiff
                ? t.chat.artifactHideChanges
                : t.chat.artifactShowChanges.replace("{count}", String(proposalDiff.lines.length))}
            </button>
            {showDiff && (
            <div
              dir="ltr"
              className="flex-1 min-h-0 max-h-44 overflow-y-auto overflow-x-auto rounded border border-border bg-background/80 font-mono text-[11px] leading-relaxed p-2 text-left"
            >
              {proposalDiff.lines.map((line, idx) => (
                <div
                  key={idx}
                  className={cn(
                    "whitespace-pre px-1 rounded-sm",
                    line.kind === "removed" &&
                      "bg-destructive/15 text-destructive",
                    line.kind === "added" &&
                      "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                    line.kind === "context" && "text-muted-foreground",
                  )}
                >
                  {line.kind === "removed"
                    ? `- ${line.text}`
                    : line.kind === "added"
                      ? `+ ${line.text}`
                      : `  ${line.text}`}
                </div>
              ))}
            </div>
            )}
          </div>
        )}
      </div>
    ) : null;

  const desktopPanel = (
    <div
      dir={dir}
      className={cn(
        "hidden lg:flex shrink-0 flex-col bg-card border-border border-s lg:w-[48%] min-w-0 transition-all duration-200 h-dvh overflow-hidden",
        isMobileViewport && "lg:w-[375px] lg:max-w-[375px]",
      )}
      role="region"
      aria-label={t.chat.artifactPreview}
    >
      <ArtifactPreviewToolbar
        isPreviewMode={isPreviewMode}
        isMobileViewport={isMobileViewport}
        onToggleMode={handleToggleMode}
        onToggleViewport={handleToggleViewport}
        onReload={handleReload}
        onDownload={handleDownload}
        onClose={onClose}
        onToggleConsole={handleToggleConsole}
        isConsoleOpen={isConsoleOpen}
        consoleErrorCount={errorCount}
        consoleLogCount={consoleLogs.length}
        onFixWithAI={handleFixWithAI}
        onResetCode={handleResetCode}
        isCodeDirty={isCodeDirty}
        isStreaming={isStreaming}
        isRepairing={isRepairing}
      />
      {repairPanel}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {isPreviewMode && artifact && (
          <div className="flex-1 min-h-0 relative overflow-hidden" style={{ background: isSvg ? "transparent" : "white" }}>
            <iframe
              ref={desktopIframeRef}
              key={reloadKey}
              srcDoc={srcDoc}
              sandbox="allow-scripts"
              style={iframeStyle}
              title={t.chat.artifactPreview}
              className="absolute inset-0"
            />
          </div>
        )}
        {!isPreviewMode && artifact && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden" dir="ltr">
            <textarea
              value={editedCode}
              onChange={(e) => handleCodeChange(e.target.value)}
              className="flex-1 min-h-0 font-mono text-xs p-3 bg-muted/30 border-0 outline-none resize-none min-w-0 text-left"
              spellCheck={false}
              placeholder={t.chat.artifactCodeEditable}
              aria-label={t.chat.artifactCodeEditable}
            />
          </div>
        )}
        {isConsoleOpen && (
          <div
            className="border-t border-border bg-muted/30 flex flex-col max-h-[35%] min-h-[120px] overflow-hidden"
            role="region"
            aria-label={t.chat.artifactConsole}
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-card shrink-0">
              <div className="flex items-center gap-2">
                <FileText className="size-4 text-muted-foreground" />
                <span className="text-sm font-medium text-foreground">{t.chat.artifactConsoleLogs}</span>
                {errorCount > 0 && (
                  <span className="bg-destructive/10 text-destructive text-xs font-medium px-1.5 py-0.5 rounded">
                    {t.chat.artifactConsoleErrorCount}: {errorCount}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleClearConsole}
                  aria-label={t.chat.artifactConsoleClear}
                  className="size-7 rounded"
                >
                  <Trash2 className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleToggleConsole}
                  aria-label={t.chat.artifactCollapseConsole}
                  className="size-7 rounded"
                >
                  <ChevronUp className="size-4" />
                </Button>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-2 font-mono text-xs text-left" dir="ltr">
              {consoleLogs.length === 0 ? (
                <p className="text-muted-foreground text-center py-8">{t.chat.artifactConsoleLogs}</p>
              ) : (
                <ul className="space-y-1" role="list">
                  {consoleLogs.map((log, index) => (
                    <li
                      key={index}
                      className={cn(
                        "group flex items-start gap-2 p-1.5 rounded break-words",
                        log.level === "error" && "bg-destructive/5",
                        log.level === "warn" && "bg-warning/5",
                      )}
                    >
                      <span
                        className={cn(
                          "shrink-0 px-1.5 py-0.5 text-[10px] font-medium rounded uppercase",
                          log.level === "error" && "bg-destructive/10 text-destructive",
                          log.level === "warn" && "bg-warning/10 text-warning",
                          log.level === "log" && "bg-muted/10 text-muted-foreground",
                        )}
                      >
                        {log.level}
                      </span>
                      <span className={cn("flex-1 min-w-0 break-words", log.level === "error" && "text-destructive/90", log.level === "warn" && "text-warning/90")}>
                        <span className="text-muted-foreground mr-2">{formatTimestamp(log.timestamp)}</span>
                        {log.message}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => handleCopyLog(log.message)}
                        aria-label={t.chat.artifactCopyLog}
                        title={t.chat.artifactCopyLog}
                        className="size-6 rounded hover:bg-muted opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <Copy className="size-3" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const mobilePanel = (
    <Sheet open={isOpen && !isDesktop} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side={dir === "rtl" ? "left" : "right"} showCloseButton={false} className="w-full max-w-sm sm:max-w-[420px] p-0 h-dvh flex flex-col pb-[env(safe-area-inset-bottom)]">
        <SheetTitle className="sr-only">{t.chat.artifactPreview}</SheetTitle>
        <SheetDescription className="sr-only">
          {artifact?.language.toUpperCase()}
        </SheetDescription>
        <ArtifactPreviewToolbar
          isPreviewMode={isPreviewMode}
          isMobileViewport={false}
          onToggleMode={handleToggleMode}
          onToggleViewport={() => {}}
          showViewportToggle={false}
          onReload={handleReload}
          onDownload={handleDownload}
          onClose={onClose}
          onToggleConsole={handleToggleConsole}
          isConsoleOpen={isConsoleOpen}
          consoleErrorCount={errorCount}
          consoleLogCount={consoleLogs.length}
          onFixWithAI={handleFixWithAI}
          onResetCode={handleResetCode}
          isCodeDirty={isCodeDirty}
          isStreaming={isStreaming}
          isRepairing={isRepairing}
        />
        {repairPanel}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {isPreviewMode && artifact && (
            <div className="flex-1 min-h-0 relative overflow-hidden" style={{ background: isSvg ? "transparent" : "white" }}>
              <iframe
                ref={mobileIframeRef}
                key={reloadKey}
                srcDoc={srcDoc}
                sandbox="allow-scripts"
                style={{ width: "100%", height: "100%", border: 0 }}
                title={t.chat.artifactPreview}
                className="absolute inset-0"
              />
            </div>
          )}
          {!isPreviewMode && artifact && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden" dir="ltr">
              <textarea
                value={editedCode}
                onChange={(e) => handleCodeChange(e.target.value)}
                className="flex-1 min-h-0 font-mono text-xs p-3 bg-muted/30 border-0 outline-none resize-none min-w-0 text-left"
                spellCheck={false}
                placeholder={t.chat.artifactCodeEditable}
                aria-label={t.chat.artifactCodeEditable}
              />
            </div>
          )}
          {isConsoleOpen && (
            <div
              className="border-t border-border bg-muted/30 flex flex-col max-h-[35%] min-h-[120px] overflow-hidden pb-[env(safe-area-inset-bottom)]"
              role="region"
              aria-label={t.chat.artifactConsole}
            >
              <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-card shrink-0">
                <div className="flex items-center gap-2">
                  <FileText className="size-4 text-muted-foreground" />
                  <span className="text-sm font-medium text-foreground">{t.chat.artifactConsoleLogs}</span>
                  {errorCount > 0 && (
                    <span className="bg-destructive/10 text-destructive text-xs font-medium px-1.5 py-0.5 rounded">
                      {t.chat.artifactConsoleErrorCount}: {errorCount}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={handleClearConsole}
                    aria-label={t.chat.artifactConsoleClear}
                    className="size-7 rounded"
                  >
                    <Trash2 className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={handleToggleConsole}
                    aria-label={t.chat.artifactCollapseConsole}
                    className="size-7 rounded"
                  >
                    <ChevronUp className="size-4" />
                  </Button>
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto p-2 font-mono text-xs text-left" dir="ltr">
                {consoleLogs.length === 0 ? (
                  <p className="text-muted-foreground text-center py-8">{t.chat.artifactConsoleLogs}</p>
                ) : (
                  <ul className="space-y-1" role="list">
                    {consoleLogs.map((log, index) => (
                      <li
                        key={index}
                        className={cn(
                          "group flex items-start gap-2 p-1.5 rounded break-words",
                          log.level === "error" && "bg-destructive/5",
                          log.level === "warn" && "bg-warning/5",
                        )}
                      >
                        <span
                          className={cn(
                            "shrink-0 px-1.5 py-0.5 text-[10px] font-medium rounded uppercase",
                            log.level === "error" && "bg-destructive/10 text-destructive",
                            log.level === "warn" && "bg-warning/10 text-warning",
                            log.level === "log" && "bg-muted/10 text-muted-foreground",
                          )}
                        >
                          {log.level}
                        </span>
                        <span className={cn("flex-1 min-w-0 break-words", log.level === "error" && "text-destructive/90", log.level === "warn" && "text-warning/90")}>
                          <span className="text-muted-foreground mr-2">{formatTimestamp(log.timestamp)}</span>
                          {log.message}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => handleCopyLog(log.message)}
                          aria-label={t.chat.artifactCopyLog}
                        title={t.chat.artifactCopyLog}
                          className="size-6 rounded hover:bg-muted opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          <Copy className="size-3" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );

  if (!artifact) return null;

  return (
    <>
      {desktopPanel}
      {mobilePanel}
    </>
  );
}