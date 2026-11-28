"use client";

import { Brain, Check, ChevronDown, Eye, Sparkles, Zap } from "lucide-react";

import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AI_MODELS,
  type AIModelConfig,
  type ModelTier,
  type VerifiedModelId,
} from "@/config/models";
import { cn } from "@/lib/utils";

interface ModelSelectorProps {
  readonly value: VerifiedModelId;
  readonly onChange: (modelId: VerifiedModelId) => void;
  readonly variant?: "header" | "composer";
  readonly align?: "start" | "center" | "end";
}

function TierIcon({ tier }: { readonly tier: ModelTier }) {
  if (tier === "fast") {
    return <Zap className="text-accent-blue size-3.5 shrink-0" />;
  }
  if (tier === "reasoning" || tier === "preview") {
    return <Brain className="text-primary size-3.5 shrink-0" />;
  }
  return <Sparkles className="text-primary size-3.5 shrink-0" />;
}

export function ModelSelector({
  value,
  onChange,
  variant = "header",
  align = "start",
}: ModelSelectorProps) {
  const { locale, t } = useLocale();
  const active: AIModelConfig =
    AI_MODELS.find((m) => m.id === value) ?? AI_MODELS[0];

  const tierLabels: Record<ModelTier, string> = {
    fast: t.header.tierFast,
    balanced: t.header.tierBalanced,
    reasoning: t.header.tierReasoning,
    preview: t.header.tierPreview,
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === "composer" ? (
          <button
            type="button"
            aria-label={t.header.selectModel}
            className="bg-muted/70 hover:bg-muted text-foreground/90 border-border inline-flex h-7 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors sm:gap-1.5 sm:px-2.5"
          >
            <TierIcon tier={active.tier} />
            <span className="max-w-20 truncate sm:max-w-none">
              {active.shortLabel}
            </span>
            <ChevronDown className="text-muted-foreground size-3 shrink-0" />
          </button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t.header.selectModel}
            className="h-8.5 gap-1.5 px-2 text-xs font-medium sm:h-8 sm:px-2.5"
          >
            <TierIcon tier={active.tier} />
            <span className="truncate sm:hidden">{active.shortLabel}</span>
            <span className="hidden max-w-44 truncate sm:inline">
              {active.label}
            </span>
            <ChevronDown className="text-muted-foreground size-3.5 shrink-0" />
          </Button>
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align={align}
        className="w-80 max-w-[calc(100vw-1.5rem)] p-1.5"
      >
        <DropdownMenuLabel className="flex items-center justify-between px-2 py-1 text-[11px]">
          <span>{t.header.modelCapabilities}</span>
          <span className="text-accent-blue font-mono text-[10px]">Gemini</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup className="flex flex-col gap-0.5">
          {AI_MODELS.map((model) => {
            const selected = model.id === active.id;
            return (
              <DropdownMenuItem
                key={model.id}
                onSelect={() => onChange(model.id)}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2",
                  selected && "bg-accent/70",
                )}
              >
                <span className="mt-0.5">
                  <TierIcon tier={model.tier} />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-foreground">
                      {model.label}
                    </span>
                    <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.2 text-[10px] font-medium">
                      {tierLabels[model.tier]}
                    </span>
                  </div>

                  <p className="text-muted-foreground mt-0.5 text-[11px] leading-snug">
                    {model.description[locale]}
                  </p>

                  <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-2 text-[10px]">
                    <span className="font-mono">
                      {model.contextWindowLabel} {t.header.contextWindow}
                    </span>
                    {model.supportsVision && (
                      <span className="inline-flex items-center gap-0.5">
                        <Eye className="size-2.5" />
                        {t.header.visionBadge}
                      </span>
                    )}
                    {model.supportsThinking && (
                      <span className="inline-flex items-center gap-0.5">
                        <Brain className="size-2.5" />
                        {t.header.thinkingBadge}
                      </span>
                    )}
                  </div>
                </div>

                {selected && (
                  <Check
                    className="text-primary mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                )}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
