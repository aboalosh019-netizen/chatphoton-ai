"use client";

import { Code2, Download, Layout, Loader2, Monitor, RotateCw, Smartphone, X, Terminal, Wrench, Undo2 } from "lucide-react";
import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ArtifactPreviewToolbarProps {
  readonly isPreviewMode: boolean;
  readonly isMobileViewport: boolean;
  readonly onToggleMode: () => void;
  readonly onToggleViewport: () => void;
  readonly onReload: () => void;
  readonly onDownload: () => void;
  readonly onClose: () => void;
  readonly onToggleConsole: () => void;
  readonly isConsoleOpen: boolean;
  readonly consoleErrorCount: number;
  readonly consoleLogCount: number;
  readonly onFixWithAI: () => void;
  readonly onResetCode: () => void;
  readonly isCodeDirty: boolean;
  readonly isStreaming: boolean;
  readonly isRepairing?: boolean;
  readonly showViewportToggle?: boolean;
  readonly className?: string;
}

export function ArtifactPreviewToolbar({
  isPreviewMode,
  isMobileViewport,
  onToggleMode,
  onToggleViewport,
  onReload,
  onDownload,
  onClose,
  onToggleConsole,
  isConsoleOpen,
  consoleErrorCount,
  consoleLogCount,
  onFixWithAI,
  onResetCode,
  isCodeDirty,
  isStreaming,
  isRepairing = false,
  showViewportToggle = true,
  className,
}: ArtifactPreviewToolbarProps) {
  const { t, dir } = useLocale();

  return (
    <div
      dir={dir}
      className={cn(
        "flex flex-nowrap items-center gap-1 bg-card border-border border-b px-3 py-2 min-w-0 overflow-x-hidden",
        className,
      )}
      role="toolbar"
      aria-label={t.chat.artifactPreview}
    >
      <div className="flex items-center gap-1 shrink-0 min-w-0">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onToggleMode}
          aria-pressed={isPreviewMode}
          aria-label={isPreviewMode ? t.chat.artifactCode : t.chat.artifactPreview}
          title={isPreviewMode ? t.chat.artifactCode : t.chat.artifactPreview}
          className={cn("size-7 rounded shrink-0", isPreviewMode && "bg-primary/10 text-primary")}
        >
          {isPreviewMode ? <Code2 className="size-4" /> : <Layout className="size-4" />}
        </Button>
        <span className="inline-flex px-1 text-xs text-muted-foreground font-mono truncate">
          {isPreviewMode ? t.chat.artifactPreview : t.chat.artifactCode}
        </span>
      </div>

      {showViewportToggle && (
      <div className="flex items-center gap-1 shrink-0 min-w-0">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onToggleViewport}
          aria-pressed={isMobileViewport}
          aria-label={isMobileViewport ? t.chat.artifactViewportDesktop : t.chat.artifactViewportMobile}
          title={isMobileViewport ? t.chat.artifactViewportDesktop : t.chat.artifactViewportMobile}
          className={cn("size-7 rounded shrink-0", isMobileViewport && "bg-primary/10 text-primary")}
        >
          {isMobileViewport ? <Monitor className="size-4" /> : <Smartphone className="size-4" />}
        </Button>
        <span className="hidden md:inline-flex px-1 text-xs text-muted-foreground font-mono truncate">
          {isMobileViewport ? t.chat.artifactViewportMobile : t.chat.artifactViewportDesktop}
        </span>
      </div>
      )}

      <div className="flex items-center gap-1 ms-auto shrink-0 min-w-0">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onToggleConsole}
          aria-pressed={isConsoleOpen}
          aria-label={isConsoleOpen ? t.chat.artifactCollapseConsole : t.chat.artifactExpandConsole}
          title={isConsoleOpen ? t.chat.artifactCollapseConsole : t.chat.artifactExpandConsole}
          className={cn("size-7 rounded shrink-0 relative", isConsoleOpen && "bg-primary/10 text-primary")}
        >
          <Terminal className="size-4" />
          {consoleLogCount > 0 && consoleErrorCount === 0 && (
            <span className="absolute -top-1 -right-1 bg-muted-foreground/60 text-white text-[10px] font-medium rounded-full h-3.5 min-w-3.5 flex items-center justify-center px-0.5" aria-hidden="true" />
          )}
          {consoleErrorCount > 0 && (
            <span className="absolute -top-1 -right-1 bg-destructive text-white text-[10px] font-medium rounded-full h-4 min-w-4 flex items-center justify-center px-0.5">
              {consoleErrorCount > 9 ? "9+" : consoleErrorCount}
            </span>
          )}
        </Button>

        {consoleErrorCount > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onFixWithAI}
            disabled={isStreaming || isRepairing}
            aria-busy={isRepairing}
            aria-label={isRepairing ? t.chat.artifactRepairLoading : t.chat.artifactFixWithAITooltip}
            title={isRepairing ? t.chat.artifactRepairLoading : t.chat.artifactFixWithAITooltip}
            className="size-7 rounded shrink-0 text-accent-blue hover:bg-accent-blue/10"
          >
            {isRepairing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Wrench className="size-4" />
            )}
          </Button>
        )}

        {!isPreviewMode && isCodeDirty && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onResetCode}
            aria-label={t.chat.artifactCodeResetTooltip}
            title={t.chat.artifactCodeResetTooltip}
            className="size-7 rounded shrink-0"
          >
            <Undo2 className="size-4" />
          </Button>
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onReload}
          aria-label={t.chat.artifactReload}
          title={t.chat.artifactReload}
          className="size-7 rounded shrink-0"
        >
          <RotateCw className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onDownload}
          aria-label={t.chat.artifactDownload}
          title={t.chat.artifactDownload}
          className="h-7 min-w-7 gap-1 rounded px-1.5 shrink-0 text-xs"
        >
          <Download className="size-4" />
          <span className="hidden md:inline">{t.chat.artifactDownload}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label={t.chat.artifactClose}
          title={t.chat.artifactClose}
          className="size-7 rounded shrink-0"
        >
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}