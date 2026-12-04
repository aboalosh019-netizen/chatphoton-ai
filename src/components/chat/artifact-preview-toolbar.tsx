"use client";

import { Code2, Download, Layout, Monitor, RotateCw, Smartphone, X } from "lucide-react";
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
  className,
}: ArtifactPreviewToolbarProps) {
  const { t, dir } = useLocale();

  return (
    <div
      dir={dir}
      className={cn(
        "flex items-center gap-1.5 bg-card border-border border-b px-3 py-2",
        className,
      )}
      role="toolbar"
      aria-label={t.chat.artifactPreview}
    >
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onToggleMode}
          aria-pressed={isPreviewMode}
          aria-label={isPreviewMode ? t.chat.artifactCode : t.chat.artifactPreview}
          title={isPreviewMode ? t.chat.artifactCode : t.chat.artifactPreview}
          className={cn("size-7 rounded", isPreviewMode && "bg-primary/10 text-primary")}
        >
          {isPreviewMode ? <Code2 className="size-4" /> : <Layout className="size-4" />}
        </Button>
        <span className="hidden sm:inline-flex px-1 text-xs text-muted-foreground font-mono">
          {isPreviewMode ? t.chat.artifactPreview : t.chat.artifactCode}
        </span>
      </div>

      <div className="flex w-full justify-center items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onToggleViewport}
          aria-pressed={isMobileViewport}
          aria-label={isMobileViewport ? t.chat.artifactViewportDesktop : t.chat.artifactViewportMobile}
          title={isMobileViewport ? t.chat.artifactViewportDesktop : t.chat.artifactViewportMobile}
          className={cn("size-7 rounded", isMobileViewport && "bg-primary/10 text-primary")}
        >
          {isMobileViewport ? <Monitor className="size-4" /> : <Smartphone className="size-4" />}
        </Button>
        <span className="hidden md:inline-flex px-1 text-xs text-muted-foreground font-mono">
          {isMobileViewport ? t.chat.artifactViewportMobile : t.chat.artifactViewportDesktop}
        </span>
      </div>

      <div className="flex items-center gap-1 ms-auto">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onReload}
          aria-label={t.chat.artifactReload}
          title={t.chat.artifactReload}
          className="size-7 rounded"
        >
          <RotateCw className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onDownload}
          aria-label={t.chat.artifactDownload}
          title={t.chat.artifactDownload}
          className="size-7 rounded"
        >
          <Download className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label={t.chat.artifactClose}
          title={t.chat.artifactClose}
          className="size-7 rounded"
        >
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}