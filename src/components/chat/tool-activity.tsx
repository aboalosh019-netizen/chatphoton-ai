"use client";

import {
  AlertCircle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  FileJson2,
  Globe,
  Link2,
  Loader2,
  Wrench,
} from "lucide-react";
import { useState } from "react";

import { useLocale } from "@/components/providers/locale-provider";
import { isAllowedToolId } from "@/config/tools";
import { cn } from "@/lib/utils";
import type { GroundingCitation, ToolInvocation } from "@/types/chat";

function InvocationIcon({ toolName }: { readonly toolName: string }) {
  if (toolName === "web_search") {
    return <Globe className="text-accent-blue size-3.5 shrink-0" />;
  }
  if (toolName === "url_reader") {
    return <Link2 className="text-accent-blue size-3.5 shrink-0" />;
  }
  if (toolName === "calculator") {
    return <Calculator className="text-primary size-3.5 shrink-0" />;
  }
  if (toolName === "datetime") {
    return <Clock className="text-primary size-3.5 shrink-0" />;
  }
  if (toolName === "structured_analyzer") {
    return <FileJson2 className="text-primary size-3.5 shrink-0" />;
  }
  return <Wrench className="text-muted-foreground size-3.5 shrink-0" />;
}

function sanitizeCitationHref(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function ToolActivityTrace({
  invocations,
}: {
  readonly invocations: readonly ToolInvocation[];
}) {
  const { t } = useLocale();
  const [expanded, setExpanded] = useState(false);

  if (invocations.length === 0) return null;

  const hasRunning = invocations.some((inv) => inv.status === "running");
  const latestRunning = invocations.find((inv) => inv.status === "running");

  const resolveToolLabel = (toolName: string): string => {
    if (isAllowedToolId(toolName)) {
      return t.tools.items[toolName].label;
    }
    return toolName;
  };

  return (
    <div className="border-border bg-card/70 overflow-hidden rounded-xl border text-xs">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="hover:bg-muted/50 flex w-full items-center justify-between gap-2 px-3 py-2 text-start transition-colors sm:py-1.5"
      >
        <span className="flex min-w-0 items-center gap-2">
          {hasRunning ? (
            <Loader2 className="text-accent-blue size-3.5 shrink-0 animate-spin" />
          ) : (
            <CheckCircle2 className="text-success size-3.5 shrink-0" />
          )}
          <span className="truncate font-medium text-foreground">
            {hasRunning && latestRunning
              ? `${resolveToolLabel(latestRunning.toolName)}…`
              : `${t.tools.usedToolsCount} (${invocations.length})`}
          </span>
        </span>

        <ChevronDown
          className={cn(
            "text-muted-foreground size-3.5 shrink-0 transition-transform",
            expanded && "rotate-180",
          )}
        />
      </button>

      {expanded && (
        <div className="border-border divide-border divide-y border-t px-3 py-1.5">
          {invocations.map((inv) => (
            <div
              key={inv.callId}
              className="flex items-start justify-between gap-2 py-1.5 first:pt-0.5 last:pb-0.5"
            >
              <div className="flex min-w-0 items-start gap-2">
                <span className="mt-0.5">
                  <InvocationIcon toolName={inv.toolName} />
                </span>
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    {resolveToolLabel(inv.toolName)}
                  </p>
                  {inv.summary && (
                    <p
                      dir="auto"
                      className="text-muted-foreground mt-0.5 line-clamp-2 text-[11px]"
                    >
                      {inv.summary}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                {typeof inv.durationMs === "number" && inv.durationMs > 0 && (
                  <span className="text-muted-foreground font-mono text-[10px]">
                    {inv.durationMs}ms
                  </span>
                )}
                {inv.status === "running" ? (
                  <Loader2 className="text-accent-blue size-3.5 animate-spin" />
                ) : inv.status === "error" ? (
                  <AlertCircle className="text-destructive size-3.5" />
                ) : (
                  <CheckCircle2 className="text-success size-3.5" />
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function GroundingCitationsBar({
  citations,
}: {
  readonly citations: readonly GroundingCitation[];
}) {
  const { t } = useLocale();
  const validCitations = citations
    .map((c) => {
      const safeHref = sanitizeCitationHref(c.url);
      return safeHref ? { ...c, safeHref } : null;
    })
    .filter((c): c is GroundingCitation & { readonly safeHref: string } =>
      Boolean(c),
    );

  if (validCitations.length === 0) return null;

  return (
    <div className="space-y-1.5 pt-1">
      <p className="text-muted-foreground flex items-center gap-1.5 text-[11px] font-medium">
        <Globe className="text-accent-blue size-3" />
        <span>{t.tools.sourcesHeading}</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {validCitations.map((cit) => (
          <a
            key={cit.safeHref}
            href={cit.safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="bg-muted/65 hover:bg-muted border-border text-foreground inline-flex max-w-60 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors"
          >
            <span className="truncate font-medium">
              {cit.title || cit.domain || cit.safeHref}
            </span>
            <ExternalLink className="text-muted-foreground size-2.5 shrink-0" />
          </a>
        ))}
      </div>
    </div>
  );
}
