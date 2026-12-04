"use client";

import { useMemo, useRef, useState } from "react";

import { ArtifactPreviewToolbar } from "@/components/chat/artifact-preview-toolbar";
import { useLocale } from "@/components/providers/locale-provider";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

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

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self';">`;

function buildHtmlSrcDoc(code: string, isFullDocument: boolean): string {
  if (isFullDocument) {
    const headEnd = code.indexOf("</head>");
    if (headEnd !== -1) {
      return code.slice(0, headEnd) + CSP_META + code.slice(headEnd);
    }
    const htmlStart = code.toLowerCase().indexOf("<html");
    if (htmlStart !== -1) {
      const gtIndex = code.indexOf(">", htmlStart);
      if (gtIndex !== -1) {
        return code.slice(0, gtIndex + 1) + `<head>${CSP_META}</head>` + code.slice(gtIndex + 1);
      }
    }
    return `<!DOCTYPE html><html><head>${CSP_META}</head><body>${code}</body></html>`;
  }
  return `<!DOCTYPE html><html><head>${CSP_META}<style>${RESET_CSS}</style></head><body>${code}</body></html>`;
}

function buildSvgSrcDoc(code: string): string {
  const centeredSvg = `
    <div style="display:flex;align-items:center;justify-content:center;min-height:100vh;padding:1rem;">
      ${code.trim()}
    </div>
  `;
  return `<!DOCTYPE html><html><head>${CSP_META}<style>${RESET_CSS}body{background:transparent;}</style></head><body>${centeredSvg}</body></html>`;
}

export function ArtifactPreviewPanel({
  artifact,
  isOpen,
  onClose,
  dir,
}: ArtifactPreviewPanelProps) {
  const { t } = useLocale();
  const [isPreviewMode, setIsPreviewMode] = useState(true);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const isSvg = artifact?.language.toLowerCase() === "svg";

  const srcDoc = useMemo(() => {
    if (!artifact) return "";
    if (isSvg) return buildSvgSrcDoc(artifact.code);
    const code = artifact.code;
    const isFullDoc = /<!doctype html/i.test(code) || /<html/i.test(code);
    return buildHtmlSrcDoc(code, isFullDoc);
  }, [artifact, isSvg]);

  const handleToggleMode = () => setIsPreviewMode((prev) => !prev);
  const handleToggleViewport = () => setIsMobileViewport((prev) => !prev);
  const handleReload = () => setReloadKey((k) => k + 1);
  const handleDownload = () => {
    if (!artifact) return;
    const blob = new Blob([artifact.code], {
      type: isSvg ? "image/svg+xml" : "text/html",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `artifact.${isSvg ? "svg" : "html"}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const iframeStyle = useMemo(() => {
    if (isMobileViewport) {
      return {
        width: "375px",
        maxWidth: "100%",
        margin: "0 auto",
        border: "1px solid hsl(var(--border))",
        borderRadius: "0.75rem",
        boxShadow: "0 10px 40px rgba(0,0,0,0.3)",
      } as React.CSSProperties;
    }
    return { width: "100%", height: "100%", border: 0 } as React.CSSProperties;
  }, [isMobileViewport]);

  const desktopPanel = (
    <div
      dir={dir}
      className={cn(
        "flex flex-col bg-card border-border border-s lg:w-[48%] min-w-0 transition-all duration-200",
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
      />
      {isPreviewMode && artifact && (
        <div className="flex-1 min-h-0 relative overflow-hidden" style={{ background: isSvg ? "transparent" : "white" }}>
          <iframe
            ref={iframeRef}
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
        <div className="flex-1 min-h-0 overflow-auto p-4 font-mono text-xs bg-muted/30">
          <pre className="whitespace-pre-wrap break-words">{artifact.code}</pre>
        </div>
      )}
    </div>
  );

  const mobilePanel = (
    <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side={dir === "rtl" ? "left" : "right"} className="w-full max-w-sm sm:max-w-[420px] p-0 h-dvh flex flex-col">
        <SheetHeader className="p-4 border-b border-border">
          <SheetTitle className="text-sm font-medium truncate">{t.chat.artifactPreview}</SheetTitle>
          <SheetDescription className="text-xs">
            {artifact?.language.toUpperCase()} · {artifact?.messageId.slice(0, 8)}
          </SheetDescription>
        </SheetHeader>
        <ArtifactPreviewToolbar
          isPreviewMode={isPreviewMode}
          isMobileViewport={false}
          onToggleMode={handleToggleMode}
          onToggleViewport={() => {}}
          onReload={handleReload}
          onDownload={handleDownload}
          onClose={onClose}
        />
        {isPreviewMode && artifact && (
          <div className="flex-1 min-h-0 relative overflow-hidden" style={{ background: isSvg ? "transparent" : "white" }}>
            <iframe
              ref={iframeRef}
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
          <div className="flex-1 min-h-0 overflow-auto p-4 font-mono text-xs bg-muted/30">
            <pre className="whitespace-pre-wrap break-words">{artifact.code}</pre>
          </div>
        )}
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