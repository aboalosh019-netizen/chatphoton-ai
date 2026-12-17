"use client";

import {
  Brain,
  Check,
  ChevronDown,
  Crown,
  Eye,
  Flame,
  Lock,
  Sparkles,
  Zap,
} from "lucide-react";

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
  getModelById,
  isProModel,
  isUncensoredModel,
  type AIModelConfig,
  type ModelCapabilityCategory,
  type VerifiedModelId,
} from "@/config/models";
import { hasProModelAccess } from "@/config/plans";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";

function CategoryIcon({
  category,
  uncensored,
}: {
  readonly category: ModelCapabilityCategory;
  readonly uncensored?: boolean;
}) {
  if (uncensored) {
    return <Flame className="text-accent-blue size-3.5 shrink-0" />;
  }
  if (category === "fast") {
    return <Zap className="text-accent-blue size-3.5 shrink-0" />;
  }
  if (category === "reasoning" || category === "preview") {
    return <Brain className="text-primary size-3.5 shrink-0" />;
  }
  return <Sparkles className="text-primary size-3.5 shrink-0" />;
}

interface ModelSelectorProps {
  readonly value: VerifiedModelId;
  readonly onChange: (modelId: VerifiedModelId) => void;
  readonly variant?: "header" | "composer" | "retry-popover";
  readonly align?: "start" | "center" | "end";
}

export function ModelSelector({
  value,
  onChange,
  variant = "header",
  align = "start",
}: ModelSelectorProps) {
  const { locale, t } = useLocale();
  const { accountUsage } = useNexaWorkspace();
  const userIsPro = accountUsage.plan === "pro";
  const canUseProModels = hasProModelAccess(accountUsage);
  const trial = accountUsage.trial;
  const trialActive =
    !userIsPro &&
    Boolean(
      trial &&
        (trial.status === "eligible" ||
          (trial.status === "active" && trial.messagesRemaining > 0)),
    );

  const active: AIModelConfig = getModelById(value);

  const categoryLabels: Record<ModelCapabilityCategory, string> = {
    fast: t.header.tierFast,
    balanced: t.header.tierBalanced,
    reasoning: t.header.tierReasoning,
    preview: t.header.tierPreview,
  };

  const isRetryPopover = variant === "retry-popover";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {isRetryPopover ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t.chat.retryWithModel}
            className="h-7 gap-1.5 px-2 text-xs font-medium"
          >
            <CategoryIcon
              category={active.category}
              uncensored={active.uncensored}
            />
            <span className="truncate max-w-[120px]">{active.shortLabel}</span>
            <ChevronDown className="text-muted-foreground size-3 shrink-0 rtl:rotate-180" />
          </Button>
        ) : variant === "composer" ? (
          <button
            type="button"
            aria-label={t.header.selectModel}
            className="bg-muted/70 hover:bg-muted text-foreground/90 border-border inline-flex h-7 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors sm:gap-1.5 sm:px-2.5"
          >
            <CategoryIcon
              category={active.category}
              uncensored={active.uncensored}
            />
            <span className="max-w-22 truncate sm:max-w-none">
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
            <CategoryIcon
              category={active.category}
              uncensored={active.uncensored}
            />
            <span className="hidden md:inline-flex items-center gap-1">
              <span className="truncate sm:hidden">{active.shortLabel}</span>
              <span className="hidden max-w-44 truncate sm:inline">{active.label}</span>
            </span>
            <ChevronDown className="text-muted-foreground size-3.5 shrink-0 hidden md:flex" />
          </Button>
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align={align}
        className={cn(
          "max-h-[min(78dvh,32rem)] overflow-y-auto p-1.5",
          isRetryPopover ? "w-64 max-w-[calc(100vw-1.5rem)]" : "w-84 max-w-[calc(100vw-1.5rem)]",
        )}
      >
        {!isRetryPopover && (
          <>
            <DropdownMenuLabel className="flex items-center justify-between px-2 py-1 text-[11px]">
              <span>{t.header.modelCapabilities}</span>
              <span className="text-accent-blue font-mono text-[10px] uppercase">
                {userIsPro
                  ? t.billing.planPro
                  : trialActive
                  ? locale === "ar"
                    ? "تجربة Pro"
                    : "Pro Trial"
                  : t.billing.planFree}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuGroup className="flex flex-col gap-0.5">
          {AI_MODELS.map((model) => {
            const selected = model.id === active.id;
            const proRequired = isProModel(model);
            const lockedForUser = proRequired && !canUseProModels;
            const uncensored = isUncensoredModel(model);

            return (
              <DropdownMenuItem
                key={model.id}
                onSelect={() => {
                  if (!lockedForUser) {
                    onChange(model.id);
                  }
                }}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5",
                  selected && "bg-accent/70",
                  lockedForUser && "opacity-50 cursor-not-allowed",
                  isRetryPopover && "gap-1.5 px-2 py-1",
                )}
                disabled={lockedForUser}
              >
                <span className="mt-0.5 shrink-0">
                  <CategoryIcon
                    category={model.category}
                    uncensored={uncensored}
                  />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="truncate text-xs font-medium text-foreground">
                      {model.label}
                    </span>

                    {proRequired ? (
                      <span className="border-primary/35 bg-primary/15 text-primary inline-flex items-center gap-0.5 rounded px-1 py-0.1 text-[10px] font-semibold shrink-0">
                        {lockedForUser ? (
                          <Lock className="size-2" />
                        ) : (
                          <Crown className="size-2" />
                        )}
                        <span>{t.header.proBadge}</span>
                      </span>
                    ) : !isRetryPopover ? (
                      <span className="bg-muted text-muted-foreground rounded px-1 py-0.1 text-[10px] font-medium shrink-0">
                        {categoryLabels[model.category]}
                      </span>
                    ) : null}

                    {uncensored && (
                      <span className="border-accent-blue/35 bg-accent-blue/15 text-accent-blue rounded border px-1 py-0.1 text-[10px] font-medium shrink-0">
                        {t.header.uncensoredBadge}
                      </span>
                    )}
                  </div>

                  {!isRetryPopover && model.realModelName && (
                    <div className="text-muted-foreground/80 mt-0.5 font-mono text-[10px] leading-tight">
                      {model.realModelName}
                    </div>
                  )}

                  {!isRetryPopover && (
                    <p className="text-muted-foreground mt-0.5 text-[11px] leading-snug">
                      {model.description[locale]}
                    </p>
                  )}

                  {!isRetryPopover && (
                    <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-[10px]">
                      <span className="font-mono">
                        {model.provider === "gemini"
                          ? t.header.providerGemini
                          : t.header.providerCloud}{" "}
                        · {model.contextWindowLabel} {t.header.contextWindow}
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
                  )}
                </div>

                {selected ? (
                  <Check
                    className="text-primary mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : lockedForUser ? (
                  <Lock
                    className="text-muted-foreground mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                ) : null}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}