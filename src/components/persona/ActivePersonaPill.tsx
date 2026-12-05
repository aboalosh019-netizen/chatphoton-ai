"use client";

import { Bot, X, ChevronDown } from "lucide-react";
import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";
import { LUCIDE_ICON_MAP } from "@/components/persona/PersonaStudio";

interface ActivePersonaPillProps {
  className?: string;
  variant?: "default" | "compact";
}

export function ActivePersonaPill({ className, variant = "default" }: ActivePersonaPillProps) {
  const { t, dir } = useLocale();
  const { activePersona, setActivePersona, openPersonaStudio } = useNexaWorkspace();

  if (!activePersona) return null;

  const IconComponent = LUCIDE_ICON_MAP[activePersona.icon as keyof typeof LUCIDE_ICON_MAP] ?? Bot;

  const isCompact = variant === "compact";

  return (
    <DropdownMenu dir={dir}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={openPersonaStudio}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border-border bg-muted/50 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-muted",
            className,
            isCompact && "px-2",
          )}
          aria-label={`${activePersona.name} · ${t.persona.activePersona}`}
        >
          <span className="bg-primary/10 text-primary flex size-6 items-center justify-center rounded-full">
            <IconComponent className="size-3.5" aria-hidden="true" />
          </span>
          {!isCompact && (
            <>
              <span className="truncate max-w-[120px] text-foreground">{activePersona.name}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setActivePersona(null);
                }}
                className="ml-1 flex size-5 items-center justify-center rounded-full hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                aria-label={t.persona.clearPersona}
              >
                <X className="size-3" />
              </button>
              <ChevronDown className="text-muted-foreground size-3.5 shrink-0" />
            </>
          )}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-56 p-1">
        <DropdownMenuLabel className="px-2 py-1.5">
          <p className="truncate text-xs font-semibold text-foreground">{t.persona.activePersona}</p>
          <p className="text-muted-foreground mt-0.5 truncate text-[11px] font-normal">{activePersona.name}</p>
        </DropdownMenuLabel>

        <DropdownMenuSeparator />

        <DropdownMenuItem onSelect={openPersonaStudio}>
          <Bot className="size-3.5" />
          <span>{t.persona.editPersona}</span>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          variant="destructive"
          onSelect={() => setActivePersona(null)}
        >
          <X className="size-3.5" />
          <span>{t.persona.clearPersona}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ActivePersonaIndicator() {
  const { t, dir } = useLocale();
  const { activePersona, setActivePersona, openPersonaStudio } = useNexaWorkspace();

  if (!activePersona) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={openPersonaStudio}
        className="text-muted-foreground hover:text-foreground size-8"
        aria-label={t.persona.noActivePersona}
        title={t.persona.noActivePersona}
      >
        <Bot className="size-4" />
      </Button>
    );
  }

  const IconComponent = LUCIDE_ICON_MAP[activePersona.icon as keyof typeof LUCIDE_ICON_MAP] ?? Bot;

  return (
    <DropdownMenu dir={dir}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={openPersonaStudio}
          className="hover:bg-muted/70 inline-flex items-center gap-1.5 rounded-full border-border bg-muted/50 px-2.5 py-1 text-xs font-medium transition-colors"
          aria-label={`${activePersona.name} · ${t.persona.activePersona}`}
        >
          <span className="bg-primary/10 text-primary flex size-6 items-center justify-center rounded-full">
            <IconComponent className="size-3.5" aria-hidden="true" />
          </span>
          <span className="truncate max-w-[120px] text-foreground">{activePersona.name}</span>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setActivePersona(null);
            }}
            className="ml-1 flex size-5 items-center justify-center rounded-full hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
            aria-label={t.persona.clearPersona}
          >
            <X className="size-3" />
          </button>
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-56 p-1">
        <DropdownMenuLabel className="px-2 py-1.5">
          <p className="truncate text-xs font-semibold text-foreground">{t.persona.activePersona}</p>
          <p className="text-muted-foreground mt-0.5 truncate text-[11px] font-normal">{activePersona.name}</p>
        </DropdownMenuLabel>

        <DropdownMenuSeparator />

        <DropdownMenuItem onSelect={openPersonaStudio}>
          <Bot className="size-3.5" />
          <span>{t.persona.editPersona}</span>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          variant="destructive"
          onSelect={() => setActivePersona(null)}
        >
          <X className="size-3.5" />
          <span>{t.persona.clearPersona}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}