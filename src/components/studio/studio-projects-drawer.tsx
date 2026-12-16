"use client";

import { Check, FolderOpen, Loader2, Pencil, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { Dictionary, Locale } from "@/config/i18n";
import type { StudioProjectSummary } from "@/lib/studio/projects";
import { cn } from "@/lib/utils";

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["week", 604_800],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

/** "3 hours ago" / "منذ 3 ساعات" style label. */
export function formatRelativeTime(iso: string, locale: Locale, now = Date.now()): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const seconds = Math.round((time - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  }
  return rtf.format(0, "minute");
}

interface StudioProjectsDrawerProps {
  readonly open: boolean;
  readonly labels: Dictionary["studio"];
  readonly locale: Locale;
  readonly projects: readonly StudioProjectSummary[];
  readonly loading: boolean;
  readonly unavailable: boolean;
  readonly currentProjectId: string | null;
  readonly onClose: () => void;
  readonly onOpenProject: (id: string) => void;
  readonly onRename: (id: string, title: string) => Promise<boolean>;
  readonly onDelete: (id: string) => Promise<boolean>;
}

export function StudioProjectsDrawer({
  open,
  labels,
  locale,
  projects,
  loading,
  unavailable,
  currentProjectId,
  onClose,
  onOpenProject,
  onRename,
  onDelete,
}: StudioProjectsDrawerProps) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setEditingId(null);
        setConfirmId(null);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleClose = () => {
    setEditingId(null);
    setConfirmId(null);
    onClose();
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? projects.filter((p) => p.title.toLowerCase().includes(q)) : projects;
  }, [projects, query]);

  if (!open) return null;

  const submitRename = async (id: string) => {
    const title = editTitle.trim();
    if (!title) return;
    setBusyId(id);
    const ok = await onRename(id, title);
    setBusyId(null);
    if (ok) setEditingId(null);
  };

  const confirmDelete = async (id: string) => {
    setBusyId(id);
    await onDelete(id);
    setBusyId(null);
    setConfirmId(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label={labels.myProjects}>
      <button
        type="button"
        aria-label={labels.projectsClose}
        onClick={handleClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <aside className="studio-enter relative ms-auto flex h-dvh w-full max-w-sm flex-col overflow-x-hidden border-s border-white/[0.08] bg-[#0a0b0f] text-white shadow-2xl">
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-4">
          <span className="inline-flex min-w-0 items-center gap-2 text-sm font-semibold">
            <FolderOpen className="size-4 shrink-0 text-violet-300" aria-hidden="true" />
            <span className="truncate">{labels.myProjects}</span>
          </span>
          <button
            type="button"
            onClick={handleClose}
            aria-label={labels.projectsClose}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-white/55 hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="shrink-0 p-3">
          <label className="flex h-9 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 focus-within:border-violet-400/40">
            <Search className="size-3.5 text-white/40" aria-hidden="true" />
            <span className="sr-only">{labels.searchProjects}</span>
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={labels.searchProjects}
              dir="auto"
              className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder:text-white/30 focus:outline-none"
            />
          </label>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {unavailable ? (
            <p className="rounded-xl border border-amber-400/20 bg-amber-500/[0.06] px-3 py-2.5 text-xs text-amber-100/80">
              {labels.historyUnavailable}
            </p>
          ) : loading && projects.length === 0 ? (
            <div className="flex justify-center py-10">
              <Loader2 className="size-5 animate-spin text-white/40" aria-hidden="true" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-xs text-white/40">{labels.noProjects}</p>
          ) : (
            <ul className="space-y-1.5">
              {filtered.map((project) => {
                const editing = editingId === project.id;
                const confirming = confirmId === project.id;
                const busy = busyId === project.id;
                return (
                  <li
                    key={project.id}
                    className={cn(
                      "rounded-xl border bg-white/[0.025] p-2.5 transition-colors",
                      project.id === currentProjectId ? "border-violet-400/35" : "border-white/[0.07]",
                    )}
                  >
                    {editing ? (
                      <form
                        className="flex items-center gap-1.5"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void submitRename(project.id);
                        }}
                      >
                        <input
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          maxLength={160}
                          autoFocus
                          dir="auto"
                          aria-label={labels.renameProject}
                          className="h-9 min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 text-xs text-white focus:border-violet-400/50 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={busy || !editTitle.trim()}
                          aria-label={labels.projectsSave}
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-violet-500/20 text-violet-100 disabled:opacity-40"
                        >
                          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label={labels.projectsCancel}
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-white/50 hover:bg-white/[0.06]"
                        >
                          <X className="size-3.5" />
                        </button>
                      </form>
                    ) : confirming ? (
                      <div className="space-y-2">
                        <p dir="auto" className="break-words text-xs text-white/75">
                          {labels.deleteProjectConfirm.replace("{title}", project.title)}
                        </p>
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmId(null)}
                            className="h-9 rounded-lg px-3 text-xs text-white/60 hover:bg-white/[0.06]"
                          >
                            {labels.projectsCancel}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void confirmDelete(project.id)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-500/20 px-3 text-xs font-medium text-rose-100 hover:bg-rose-500/30 disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
                            {labels.deleteProject}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex min-w-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setConfirmId(null);
                            onOpenProject(project.id);
                          }}
                          className="min-w-0 flex-1 rounded-lg py-0.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
                        >
                          <span dir="auto" className="block truncate text-xs font-medium text-white/90">
                            {project.title}
                          </span>
                          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-white/40">
                            <span
                              dir="ltr"
                              className="shrink-0 rounded-full bg-violet-500/15 px-1.5 py-px font-medium text-violet-200"
                            >
                              v{project.latestVersionNumber}
                            </span>
                            <span className="truncate">{formatRelativeTime(project.updatedAt, locale)}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditTitle(project.title);
                            setEditingId(project.id);
                            setConfirmId(null);
                          }}
                          aria-label={labels.renameProject}
                          title={labels.renameProject}
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-white/45 hover:bg-white/[0.06] hover:text-white"
                        >
                          <Pencil className="size-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmId(project.id);
                            setEditingId(null);
                          }}
                          aria-label={labels.deleteProject}
                          title={labels.deleteProject}
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-white/45 hover:bg-rose-500/10 hover:text-rose-200"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
