"use client";

import {
  ArrowUp,
  BarChart3,
  ChevronDown,
  Clock3,
  Cpu,
  Gamepad2,
  LayoutTemplate,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { formatRelativeTime } from "@/components/studio/studio-projects-drawer";
import type { Dictionary, Locale, StudioStarterItem } from "@/config/i18n";
import { AI_MODELS, type VerifiedModelId } from "@/config/models";
import type { StudioProjectSummary } from "@/lib/studio/projects";
import { cn } from "@/lib/utils";

const STARTER_ICONS: Record<StudioStarterItem["id"], LucideIcon> = {
  landing: LayoutTemplate,
  game: Gamepad2,
  dashboard: BarChart3,
  portfolio: UserRound,
};

const STARTER_ACCENTS: Record<StudioStarterItem["id"], string> = {
  landing: "from-violet-500/25 text-violet-200",
  game: "from-fuchsia-500/25 text-fuchsia-200",
  dashboard: "from-sky-500/25 text-sky-200",
  portfolio: "from-emerald-500/25 text-emerald-200",
};

interface StudioModelSelectProps {
  readonly value: VerifiedModelId;
  readonly onChange: (next: VerifiedModelId) => void;
  readonly label: string;
  readonly disabled?: boolean;
}

/** Compact native model selector (accessible, keyboard-friendly, no portal). */
export function StudioModelSelect({
  value,
  onChange,
  label,
  disabled,
}: StudioModelSelectProps) {
  return (
    <label
      className={cn(
        "relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] ps-2.5 pe-7 text-xs font-medium text-white/70 transition-colors hover:border-white/15 hover:text-white focus-within:ring-2 focus-within:ring-violet-400/50",
        disabled && "pointer-events-none opacity-50",
      )}
    >
      <Cpu className="size-3.5 text-violet-300/80" aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as VerifiedModelId)}
        className="max-w-[9.5rem] cursor-pointer appearance-none truncate bg-transparent outline-none"
      >
        {AI_MODELS.map((model) => (
          <option key={model.id} value={model.id} className="bg-[#111218] text-white">
            {model.shortLabel}
          </option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute end-2.5 size-3.5 text-white/40"
        aria-hidden="true"
      />
    </label>
  );
}

interface StudioLaunchpadProps {
  readonly labels: Dictionary["studio"];
  readonly locale: Locale;
  readonly modelId: VerifiedModelId;
  readonly onModelChange: (next: VerifiedModelId) => void;
  readonly onSubmit: (prompt: string) => void;
  readonly recentProjects?: readonly StudioProjectSummary[];
  readonly onOpenProject?: (id: string) => void;
  readonly onOpenAllProjects?: () => void;
}

const RECENT_PROJECTS_SHOWN = 6;

export function StudioLaunchpad({
  labels,
  locale,
  modelId,
  onModelChange,
  onSubmit,
  recentProjects = [],
  onOpenProject,
  onOpenAllProjects,
}: StudioLaunchpadProps) {
  const [draft, setDraft] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 240)}px`;
  }, [draft]);

  const submit = (text: string) => {
    const prompt = text.trim();
    if (!prompt) return;
    onSubmit(prompt);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit(draft);
    }
  };

  const canSubmit = draft.trim().length > 0;

  return (
    <div className="studio-enter relative flex min-h-0 flex-1 flex-col items-center overflow-x-hidden overflow-y-auto px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-[8vh] sm:px-6 sm:pt-[12vh]">
      {/* Ambient glow */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute left-1/2 top-[-18%] h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(124,58,237,0.28),transparent)] blur-2xl" />
        <div className="absolute bottom-[-25%] left-[10%] h-[420px] w-[520px] rounded-full bg-[radial-gradient(closest-side,rgba(14,165,233,0.12),transparent)] blur-3xl" />
        <div className="absolute inset-0 bg-[linear-gradient(to_bottom,transparent,rgba(5,6,8,0.9))]" />
        <div className="absolute inset-0 opacity-[0.035] [background-image:linear-gradient(rgba(255,255,255,0.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.6)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />
      </div>

      <div className="relative z-10 flex w-full max-w-3xl flex-col items-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/25 bg-violet-500/[0.1] px-3 py-1 text-[11px] font-medium text-violet-200/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] rtl:tracking-normal">
          <Sparkles className="size-3" aria-hidden="true" />
          {labels.heroEyebrow}
        </span>

        <h1
          className={cn(
            "mt-5 text-balance bg-gradient-to-b from-white via-white to-white/55 bg-clip-text text-center text-4xl font-semibold text-transparent sm:text-5xl",
            locale === "ar" ? "leading-[1.35]" : "tracking-[-0.03em]",
          )}
        >
          {labels.heroTitle}
        </h1>
        <p className="mt-4 max-w-xl text-balance text-center text-sm leading-relaxed text-white/50 sm:text-base">
          {labels.heroSubtitle}
        </p>

        {/* Glowing prompt */}
        <form
          className="group relative mt-9 w-full"
          onSubmit={(e) => {
            e.preventDefault();
            submit(draft);
          }}
        >
          <div
            aria-hidden="true"
            className="absolute -inset-px rounded-[26px] bg-gradient-to-r from-violet-500/50 via-fuchsia-500/30 to-sky-500/40 opacity-60 blur-md transition-opacity duration-300 group-focus-within:opacity-100"
          />
          <div className="relative rounded-3xl border border-white/[0.12] bg-[#0c0d12]/95 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_24px_80px_-24px_rgba(124,58,237,0.55)] backdrop-blur-xl">
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={labels.promptPlaceholder}
              aria-label={labels.promptPlaceholder}
              rows={3}
              dir="auto"
              className="block max-h-60 min-h-[84px] w-full resize-none bg-transparent px-2 py-1.5 text-base leading-relaxed sm:text-[15px] text-white placeholder:text-white/40 focus:outline-none"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <StudioModelSelect
                value={modelId}
                onChange={onModelChange}
                label={labels.modelLabel}
              />
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black shadow-[0_0_24px_-4px_rgba(167,139,250,0.7)] transition-[transform,opacity,box-shadow] duration-150 hover:shadow-[0_0_32px_-2px_rgba(167,139,250,0.9)] active:scale-[0.97] disabled:opacity-30 disabled:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
              >
                <span>{labels.build}</span>
                <ArrowUp className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </form>

        {recentProjects.length > 0 && onOpenProject ? (
          <section className="mt-10 w-full" aria-label={labels.recentProjects}>
            <div className="mb-3 flex min-w-0 items-center justify-between gap-2">
              <p
                className={cn(
                  "min-w-0 truncate text-[11px] font-medium text-white/55",
                  locale !== "ar" && "uppercase tracking-[0.18em]",
                )}
              >
                {labels.recentProjects}
              </p>
              {onOpenAllProjects ? (
                <button
                  type="button"
                  onClick={onOpenAllProjects}
                  className="inline-flex h-9 shrink-0 items-center rounded-lg px-2.5 text-[11px] font-medium text-violet-200/80 hover:bg-white/[0.05] hover:text-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
                >
                  {labels.viewAllProjects}
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {recentProjects.slice(0, RECENT_PROJECTS_SHOWN).map((project) => (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => onOpenProject(project.id)}
                  className="flex min-w-0 items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5 text-start transition-colors hover:border-white/15 hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
                >
                  <span
                    dir="ltr"
                    className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-[11px] font-semibold text-violet-200"
                  >
                    v{project.latestVersionNumber}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate text-xs font-medium text-white/85">
                      {project.title}
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-white/40">
                      <Clock3 className="size-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{formatRelativeTime(project.updatedAt, locale)}</span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {/* Starters */}
        <div className="mt-10 w-full">
          <p
            className={cn(
              "mb-3 text-center text-[11px] font-medium text-white/55",
              locale !== "ar" && "uppercase tracking-[0.18em]",
            )}
          >
            {labels.startersLabel}
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {labels.starters.map((starter) => {
              const Icon = STARTER_ICONS[starter.id];
              return (
                <button
                  key={starter.id}
                  type="button"
                  onClick={() => submit(starter.prompt)}
                  className="group/card relative flex flex-col items-start gap-2.5 overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 text-start shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-[border-color,background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-violet-300/30 hover:bg-white/[0.06] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_12px_32px_-16px_rgba(124,58,237,0.6)] active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
                >
                  <span
                    className={cn(
                      "inline-flex size-9 items-center justify-center rounded-xl bg-gradient-to-br to-transparent ring-1 ring-white/[0.08]",
                      STARTER_ACCENTS[starter.id],
                    )}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-medium text-white/90">{starter.title}</span>
                  <span className="text-xs leading-relaxed text-white/45">
                    {starter.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
