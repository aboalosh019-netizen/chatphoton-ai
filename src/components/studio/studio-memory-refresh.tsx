"use client";

import { BrainCircuit, ShieldCheck, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import type { MemoryCheckpoint } from "@/components/studio/studio-memory";
import { MAX_CHECKPOINT_SUMMARY_CHARS } from "@/components/studio/studio-memory";
import type { Dictionary } from "@/config/i18n";
import { cn } from "@/lib/utils";

type Labels = Dictionary["studio"];

/** Header/toolbar trigger. Disabled while streaming or with no code yet. */
export function MemoryRefreshButton({
  labels,
  disabled,
  highlighted,
  onClick,
}: {
  readonly labels: Labels;
  readonly disabled: boolean;
  readonly highlighted: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={labels.memoryRefresh}
      title={labels.memoryRefreshHint}
      data-testid="studio-memory-refresh"
      className={cn(
        "relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60",
        highlighted ? "text-violet-200" : "text-white/55",
      )}
    >
      <BrainCircuit className="size-4 shrink-0" aria-hidden="true" />
      <span className="hidden md:inline">{labels.memoryRefresh}</span>
      {highlighted && !disabled ? (
        <span aria-hidden="true" className="absolute end-1 top-1.5 size-1.5 rounded-full bg-violet-400" />
      ) : null}
    </button>
  );
}

/** Subtle, dismissible suggestion shown once the active context grows large. */
export function MemoryRefreshSuggestion({
  labels,
  onRefresh,
  onDismiss,
}: {
  readonly labels: Labels;
  readonly onRefresh: () => void;
  readonly onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      data-testid="studio-memory-suggestion"
      className="flex shrink-0 items-center gap-2 border-b border-violet-400/20 bg-gradient-to-r from-violet-500/[0.12] via-violet-500/[0.06] to-cyan-400/[0.06] px-4 py-2 text-[11px] text-violet-100/90"
    >
      <BrainCircuit className="size-3.5 shrink-0 text-violet-300" aria-hidden="true" />
      <span className="min-w-0 flex-1">{labels.memoryRefreshSuggest}</span>
      <button
        type="button"
        onClick={onRefresh}
        className="inline-flex h-7 shrink-0 items-center rounded-md border border-violet-400/30 bg-violet-500/15 px-2 text-[11px] font-medium text-violet-100 transition-colors hover:bg-violet-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
      >
        {labels.memoryRefresh}
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={labels.memoryRefreshDismiss}
        title={labels.memoryRefreshDismiss}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-violet-100/60 hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Confirmation dialog with an optional, editable project summary. */
export function MemoryRefreshDialog({
  open,
  labels,
  versionNumber,
  defaultSummary,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  readonly labels: Labels;
  readonly versionNumber: number;
  readonly defaultSummary: string;
  readonly onConfirm: (summary: string) => void;
  readonly onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <MemoryRefreshDialogBody
      labels={labels}
      versionNumber={versionNumber}
      defaultSummary={defaultSummary}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function MemoryRefreshDialogBody({
  labels,
  versionNumber,
  defaultSummary,
  onConfirm,
  onCancel,
}: Omit<Parameters<typeof MemoryRefreshDialog>[0], "open">) {
  const [summary, setSummary] = useState(defaultSummary);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const bodyId = useId();
  const noteId = useId();

  useEffect(() => {
    confirmRef.current?.focus();
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onCancel} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="studio-enter relative w-full max-w-md rounded-2xl border border-white/10 bg-[#0c0d12] p-4 text-white shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-200 ring-1 ring-violet-400/25">
            <BrainCircuit className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <h2 id={titleId} className="text-sm font-semibold">
              {labels.memoryRefreshTitle}
            </h2>
            <p id={bodyId} className="text-xs leading-relaxed text-white/60">
              {labels.memoryRefreshBody.replace("{version}", `v${versionNumber}`)}
            </p>
          </div>
        </div>

        <p
          data-testid="studio-memory-safe"
          className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-400/20 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-100"
        >
          <ShieldCheck className="mt-px size-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
          <span>{labels.memoryRefreshSafe}</span>
        </p>

        <label htmlFor={noteId} className="mt-3 block text-[11px] font-medium text-white/55">
          {labels.memoryRefreshNoteLabel}
        </label>
        <textarea
          id={noteId}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          maxLength={MAX_CHECKPOINT_SUMMARY_CHARS}
          rows={3}
          dir="auto"
          placeholder={labels.memoryRefreshNotePlaceholder}
          className="mt-1 block w-full resize-none rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-xs leading-relaxed text-white placeholder:text-white/40 focus:border-violet-400/40 focus:outline-none"
        />

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-9 items-center rounded-lg px-3 text-xs text-white/70 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            {labels.projectsCancel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={() => onConfirm(summary)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-500/90 px-3 text-xs font-medium text-white hover:bg-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
          >
            <BrainCircuit className="size-3.5" aria-hidden="true" />
            {labels.memoryRefreshConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Timeline divider rendered at every memory checkpoint. */
export function MemoryCheckpointDivider({
  checkpoint,
  labels,
}: {
  readonly checkpoint: MemoryCheckpoint;
  readonly labels: Labels;
}) {
  return (
    <div role="separator" data-testid="studio-memory-divider" className="studio-enter space-y-1 py-1">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="cp-checkpoint-rule" />
        <span className="inline-flex max-w-[85%] items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-100/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_0_18px_-6px_rgba(52,211,153,0.5)]">
          <BrainCircuit className="size-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{labels.memoryRefreshDivider}</span>
          <span dir="ltr" className="shrink-0 text-emerald-200/70">
            · v{checkpoint.versionNumber}
          </span>
        </span>
        <span aria-hidden="true" data-end="true" className="cp-checkpoint-rule" />
      </div>
      {checkpoint.summary ? (
        <p dir="auto" className="mx-auto max-w-[90%] truncate text-center text-[11px] text-white/55" title={checkpoint.summary}>
          {checkpoint.summary}
        </p>
      ) : null}
    </div>
  );
}
