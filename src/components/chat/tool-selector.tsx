"use client";

import {
  Calculator,
  Check,
  Clock,
  FileJson2,
  Globe,
  Link2,
  SlidersHorizontal,
} from "lucide-react";

import { useLocale } from "@/components/providers/locale-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AI_TOOLS_CATALOG } from "@/config/tools";
import { cn } from "@/lib/utils";
import type { AIToolId } from "@/types/chat";

function ToolIcon({
  id,
  active,
}: {
  readonly id: AIToolId;
  readonly active?: boolean;
}) {
  const color = active ? "text-accent-blue" : "text-muted-foreground";
  if (id === "web_search") return <Globe className={cn("size-3.5 shrink-0", color)} />;
  if (id === "url_reader") return <Link2 className={cn("size-3.5 shrink-0", color)} />;
  if (id === "calculator") {
    return <Calculator className={cn("size-3.5 shrink-0", color)} />;
  }
  if (id === "datetime") return <Clock className={cn("size-3.5 shrink-0", color)} />;
  return <FileJson2 className={cn("size-3.5 shrink-0", color)} />;
}

interface ToolSelectorProps {
  readonly enabledTools: readonly AIToolId[];
  readonly onToggleTool: (toolId: AIToolId) => void;
}

export function ToolSelector({
  enabledTools,
  onToggleTool,
}: ToolSelectorProps) {
  const { t } = useLocale();
  const webSearchActive = enabledTools.includes("web_search");
  const activeCount = enabledTools.length;

  return (
    <div className="flex items-center gap-1">
      {/* One-tap Web Search Grounding toggle pill */}
      <button
        type="button"
        onClick={() => onToggleTool("web_search")}
        aria-pressed={webSearchActive}
        aria-label={t.tools.items.web_search.label}
        title={t.tools.items.web_search.label}
        className={cn(
          "inline-flex h-7 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors sm:px-2.5",
          webSearchActive
            ? "border-accent-blue/50 bg-accent-blue/15 text-accent-blue"
            : "bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground border-border",
        )}
      >
        <Globe className="size-3.5 shrink-0" />
        <span className="hidden min-[380px]:inline">
          {t.tools.webSearchShort}
        </span>
      </button>

      {/* Modular AI Tools dropdown */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t.tools.toolsMenuLabel}
            title={t.tools.toolsMenuLabel}
            className="bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground border-border inline-flex h-7 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors"
          >
            <SlidersHorizontal className="size-3.5 shrink-0" />
            {activeCount > 0 && (
              <span className="text-primary font-mono text-[10px] font-semibold">
                {activeCount}
              </span>
            )}
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="start"
          className="w-76 max-w-[calc(100vw-1.5rem)] p-1.5"
        >
          <DropdownMenuLabel className="flex items-center justify-between px-2 py-1 text-[11px]">
            <span>{t.tools.toolsMenuHeading}</span>
            <span className="text-muted-foreground font-mono text-[10px]">
              {activeCount}/{AI_TOOLS_CATALOG.length}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />

          <DropdownMenuGroup className="flex flex-col gap-0.5">
            {AI_TOOLS_CATALOG.map((entry) => {
              const isEnabled = enabledTools.includes(entry.id);
              const copy = t.tools.items[entry.id];

              return (
                <DropdownMenuItem
                  key={entry.id}
                  onSelect={(e) => {
                    e.preventDefault();
                    onToggleTool(entry.id);
                  }}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2",
                    isEnabled && "bg-accent/55",
                  )}
                >
                  <span className="mt-0.5">
                    <ToolIcon id={entry.id} active={isEnabled} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-foreground">
                      {copy.label}
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-[11px] leading-snug">
                      {copy.desc}
                    </p>
                  </div>

                  <span
                    className={cn(
                      "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
                      isEnabled
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background",
                    )}
                    aria-hidden="true"
                  >
                    {isEnabled && <Check className="size-3" />}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
