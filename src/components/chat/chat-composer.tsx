"use client";

import {
  ArrowUp,
  ChevronDown,
  Hammer,
  Info,
  Paperclip,
  Plus,
  SlidersHorizontal,
  Square,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { AttachmentChip } from "@/components/chat/attachment-chip";
import {
  AttachmentPreviewDialog,
  type PreviewableAttachment,
} from "@/components/chat/attachment-preview-dialog";
import { ModelSelector } from "@/components/chat/model-selector";
import { ToolSelector } from "@/components/chat/tool-selector";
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
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";
import {
  addDraftTokens,
  estimateContextBudget,
  estimateTokens,
  resolveEffectiveContextBudget,
} from "@/lib/ai/token-estimator";
import { getModelById } from "@/config/models";
import { PLAN_LIMITS } from "@/config/plans";

/** Mirrors `estimateMessageChars` in the context trimmer: ~1,200 chars (~300 tokens) per non-text attachment. */
const BINARY_ATTACHMENT_TOKENS = 300;

const ACCEPTED_FILE_TYPES =
  "image/png,image/jpeg,image/webp,image/gif,application/pdf,.txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.py,.sql,.yaml,.yml,.toml,.html,.css,.xml";

interface ChatComposerProps {
  readonly layoutMode?: "centered" | "docked";
}

export function ChatComposer({ layoutMode = "docked" }: ChatComposerProps) {
  const { t } = useLocale();
  const {
    composerDraft,
    setComposerDraft,
    composerTextareaRef,
    attachments,
    addAttachmentFiles,
    removeAttachment,
    enabledTools,
    toggleTool,
    projectMode,
    toggleProjectMode,
    selectedModelId,
    setSelectedModelId,
    isStreaming,
    preferences,
    sendMessage,
    stopGeneration,
    activeConversation,
    activePersona,
    accountUsage,
    startNewChat,
  } = useNexaWorkspace();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [previewTarget, setPreviewTarget] =
    useState<PreviewableAttachment | null>(null);
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);

  const syncTextareaHeight = useCallback(() => {
    const el = composerTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const bounded = Math.min(Math.max(el.scrollHeight, 44), 200);
    el.style.height = `${bounded}px`;
  }, [composerTextareaRef]);

  useEffect(() => {
    syncTextareaHeight();
  }, [composerDraft, syncTextareaHeight]);

  const canSend =
    !isStreaming && (composerDraft.trim().length > 0 || attachments.length > 0);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isStreaming) {
      stopGeneration();
      return;
    }
    if (!canSend) return;
    sendMessage();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Enter") {
      const mod = event.metaKey || event.ctrlKey;
      if (mod) {
        event.preventDefault();
        if (canSend) sendMessage();
        return;
      }
      if (!event.shiftKey && preferences.enterToSend) {
        event.preventDefault();
        if (canSend) sendMessage();
      }
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      addAttachmentFiles(files);
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setIsDragOver(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
    if (event.dataTransfer.files.length > 0) {
      addAttachmentFiles(event.dataTransfer.files);
    }
  }

  const effectiveBudget = useMemo(
    () =>
      resolveEffectiveContextBudget(
        getModelById(selectedModelId).contextWindowLabel,
        PLAN_LIMITS[accountUsage.plan].maxEstimatedContextTokens,
      ),
    [selectedModelId, accountUsage.plan],
  );

  const liveConversationMessages = activeConversation?.messages;
  // Freeze the history snapshot while streaming so each token does not rescan the conversation;
  // it resyncs (and the estimate recomputes) as soon as streaming ends.
  const [frozenMessages, setFrozenMessages] = useState(liveConversationMessages);
  if (!isStreaming && frozenMessages !== liveConversationMessages) {
    setFrozenMessages(liveConversationMessages);
  }
  const conversationMessages = isStreaming ? frozenMessages : liveConversationMessages;
  const personaSystemPrompt = activePersona?.systemPrompt;

  // History/system estimate: independent of the draft so typing does not re-scan the conversation.
  const historyEstimate = useMemo(
    () =>
      estimateContextBudget({
        draft: "",
        messages: (conversationMessages ?? []).map((m) => ({
          role: m.role,
          content: m.content,
          versions: m.versions,
          activeVersionIndex: m.activeVersionIndex,
        })),
        systemInstruction: preferences.systemInstruction,
        activePersonaSystemPrompt: personaSystemPrompt,
        modelContextWindow: effectiveBudget,
      }),
    [conversationMessages, preferences.systemInstruction, personaSystemPrompt, effectiveBudget],
  );

  const contextBudget = useMemo(() => {
    let extra = estimateTokens(composerDraft).tokens;
    for (const att of attachments) {
      extra += att.textExcerpt
        ? estimateTokens(att.textExcerpt).tokens
        : BINARY_ATTACHMENT_TOKENS;
    }
    return addDraftTokens(historyEstimate, extra);
  }, [historyEstimate, composerDraft, attachments]);

  const contextPercent = contextBudget.percent;
  const isWarning = contextPercent >= 75;
  const isCritical = contextPercent >= 95;
  const contextColorClass = isCritical
    ? "text-destructive"
    : isWarning
    ? "text-warning"
    : "text-muted-foreground";
  const contextBarClass = isCritical
    ? "bg-destructive"
    : isWarning
    ? "bg-warning"
    : "bg-muted-foreground/40";
  const contextUsedLabel = t.contextMeter.tokensUsed
    .replace("{used}", contextBudget.used.toLocaleString())
    .replace("{budget}", contextBudget.budget.toLocaleString());

  return (
    <div
      className={cn(
        "w-full",
        layoutMode === "docked" &&
          "bg-background/95 ps-safe pe-safe px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6",
      )}
    >
      <form
        onSubmit={handleSubmit}
        className="mx-auto flex w-full max-w-3xl flex-col gap-1.5"
      >
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          data-drag-over={isDragOver ? "true" : undefined}
          className={cn(
            "cp-composer-shell bg-card border-border shadow-raised flex flex-col rounded-2xl border p-2.5",
            isDragOver && "border-accent-blue ring-accent-blue/30 ring-2",
          )}
        >
          {/* Attachment preview chips */}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2 px-1 pt-0.5">
              {attachments.map((item) => (
                <AttachmentChip
                  key={item.id}
                  name={item.name}
                  mimeType={item.mimeType}
                  sizeBytes={item.sizeBytes}
                  kind={item.kind}
                  previewUrl={item.previewUrl}
                  onPreview={() =>
                    setPreviewTarget({
                      name: item.name,
                      mimeType: item.mimeType,
                      sizeBytes: item.sizeBytes,
                      kind: item.kind,
                      previewUrl: item.previewUrl,
                      textExcerpt: item.textExcerpt,
                    })
                  }
                  onRemove={() => removeAttachment(item.id)}
                />
              ))}
            </div>
          )}

          {/* Auto-resizing multiline textarea */}
          <textarea
            ref={composerTextareaRef}
            value={composerDraft}
            onChange={(e) => setComposerDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={t.composer.placeholder}
            rows={1}
            dir="auto"
            aria-label={t.composer.placeholder}
            className="placeholder:text-muted-foreground max-h-50 min-h-11 w-full resize-none bg-transparent px-2 py-1.5 text-base md:text-sm leading-relaxed text-foreground outline-none focus-visible:outline-none"
          />

          {/* Bottom composer toolbar */}
          <div className="mt-1 flex items-center justify-between gap-1.5 px-1 sm:gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1 sm:gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FILE_TYPES}
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files) {
                    addAttachmentFiles(e.target.files);
                  }
                  e.target.value = "";
                }}
              />

              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => fileInputRef.current?.click()}
                aria-label={t.composer.attachFile}
                title={t.composer.attachFile}
                className="text-muted-foreground hover:bg-muted/80 hover:text-foreground size-9 shrink-0 sm:size-8 rounded-full transition-[color,background-color,transform] duration-150 active:scale-[0.95]"
              >
                <Paperclip className="size-4" />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={toggleProjectMode}
                aria-pressed={projectMode}
                aria-label={t.composer.projectModeHint}
                title={t.composer.projectModeHint}
                className={cn(
                  "h-9 sm:h-8 shrink-0 gap-1.5 rounded-full px-2.5 text-xs font-medium transition-[color,background-color,transform] duration-150 active:scale-[0.95]",
                  projectMode
                    ? "bg-primary/10 text-primary hover:bg-primary/15"
                    : "text-muted-foreground hover:bg-muted/80 hover:text-foreground",
                )}
              >
                <Hammer className="size-4" />
                <span>{t.composer.projectMode}</span>
              </Button>

              {/* Desktop: ToolSelector + ModelSelector visible */}
              <div className="hidden sm:flex items-center gap-1">
                <ToolSelector
                  enabledTools={enabledTools}
                  onToggleTool={toggleTool}
                />

                <ModelSelector
                  value={selectedModelId}
                  onChange={setSelectedModelId}
                  variant="composer"
                  align="start"
                />
              </div>

              {/* Mobile: Combined Tools & Model button opening Sheet */}
              <Sheet open={toolsSheetOpen} onOpenChange={setToolsSheetOpen}>
                <SheetTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="sm:hidden text-muted-foreground hover:bg-muted/80 hover:text-foreground size-9 shrink-0 sm:size-8 rounded-full transition-[color,background-color,transform] duration-150 active:scale-[0.95]"
                    aria-label={`${t.tools.toolsMenuLabel} / ${t.header.selectModel}`}
                  >
                    <SlidersHorizontal className="size-4" />
                  </Button>
                </SheetTrigger>
                <SheetContent
                  side="bottom"
                  className="p-4 sm:max-w-sm max-h-[70dvh]"
                >
                  <SheetHeader>
                    <SheetTitle className="text-sm">{t.tools.toolsMenuLabel} / {t.header.selectModel}</SheetTitle>
                  </SheetHeader>
                  <div className="space-y-4 mt-4">
                    <div>
                      <h3 className="text-xs font-medium text-muted-foreground mb-2">{t.tools.toolsMenuLabel}</h3>
                      <ToolSelector
                        enabledTools={enabledTools}
                        onToggleTool={toggleTool}
                      />
                    </div>
                    <div>
                      <h3 className="text-xs font-medium text-muted-foreground mb-2">{t.header.selectModel}</h3>
                      <ModelSelector
                        value={selectedModelId}
                        onChange={setSelectedModelId}
                        variant="composer"
                        align="start"
                      />
                    </div>
                  </div>
                </SheetContent>
              </Sheet>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
            {/* Context Meter */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`${t.contextMeter.label}: ${contextBudget.percent}% (${contextUsedLabel})`}
                  className={cn(
                    "flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-medium transition-[color,background-color,transform] duration-150 hover:bg-muted/80 active:scale-[0.98] sm:h-8",
                    contextColorClass,
                  )}
                  dir="ltr"
                >
                  <span>{t.contextMeter.label}</span>
                  <span className="tabular-nums font-mono">
                    ≈{contextBudget.percent}%
                  </span>
                  <span
                    role="progressbar"
                    aria-label={t.contextMeter.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={contextBudget.percent}
                    aria-valuetext={contextUsedLabel}
                    className="bg-muted relative hidden h-0.5 w-8 overflow-hidden rounded-full min-[400px]:block"
                  >
                    <span
                      className={cn("absolute inset-y-0 start-0 block rounded-full transition-[width] duration-150", contextBarClass)}
                      style={{ width: `${contextBudget.percent}%` }}
                    />
                  </span>
                  <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 p-2">
                <DropdownMenuLabel className="flex items-center justify-between px-2 py-1.5">
                  <span className="text-xs font-semibold">{t.contextMeter.label}</span>
                  <span className={cn("font-mono text-xs tabular-nums", contextColorClass)}>
                    ≈{contextBudget.percent}% · {contextUsedLabel}
                  </span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <div className="space-y-1 px-2 py-1 text-[11px]">
                  <div className="text-muted-foreground flex justify-between">
                    <span>{t.contextMeter.breakdownDraft}</span>
                    <span className="font-mono tabular-nums">{contextBudget.breakdown.draft.toLocaleString()}</span>
                  </div>
                  <div className="text-muted-foreground flex justify-between">
                    <span>{t.contextMeter.breakdownHistory}</span>
                    <span className="font-mono tabular-nums">{contextBudget.breakdown.history.toLocaleString()}</span>
                  </div>
                  <div className="text-muted-foreground flex justify-between">
                    <span>{t.contextMeter.breakdownSystemPrompt}</span>
                    <span className="font-mono tabular-nums">{contextBudget.breakdown.systemPrompt.toLocaleString()}</span>
                  </div>
                  {contextBudget.breakdown.personaPrompt > 0 && (
                    <div className="text-muted-foreground flex justify-between">
                      <span>{t.contextMeter.breakdownPersonaPrompt}</span>
                      <span className="font-mono tabular-nums">{contextBudget.breakdown.personaPrompt.toLocaleString()}</span>
                    </div>
                  )}
                  <div className="text-muted-foreground flex justify-between">
                    <span>{t.contextMeter.breakdownFraming}</span>
                    <span className="font-mono tabular-nums">{contextBudget.breakdown.framingOverhead.toLocaleString()}</span>
                  </div>
                </div>
                <DropdownMenuSeparator />
                <div className="text-muted-foreground flex items-start gap-1 px-2 py-1.5 text-[11px]">
                  <Info className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                  <p>{t.contextMeter.estimateDisclaimer}</p>
                </div>
                {isWarning && (
                  <div className="text-warning flex items-start gap-1 px-2 py-1.5 text-[11px]">
                    <Info className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                    <p>{t.contextMeter.warningThreshold}</p>
                  </div>
                )}
                {isCritical && (
                  <div className="text-destructive flex items-start gap-1 px-2 py-1.5 text-[11px]">
                    <Info className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                    <p>{t.contextMeter.criticalThreshold}</p>
                  </div>
                )}
                {isWarning && (
                  <DropdownMenuItem
                    onSelect={() => startNewChat()}
                    className="mt-1 gap-1.5 px-2 py-1.5 text-xs font-medium"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    {t.contextMeter.newChatAction}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            {isStreaming ? (
              <Button
                type="button"
                variant="secondary"
                size="icon"
                onClick={stopGeneration}
                aria-label={t.composer.stop}
                title={t.composer.stop}
                className="border-border hover:bg-secondary/80 hover:border-foreground/20 size-9 shrink-0 sm:size-8 rounded-full border transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.94]"
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                disabled={!canSend}
                aria-label={t.composer.send}
                title={t.composer.send}
                className="size-9 shrink-0 sm:size-8 rounded-full shadow-subtle transition-[color,background-color,box-shadow,transform,opacity] duration-150 hover:brightness-110 active:scale-[0.94] disabled:hover:brightness-100 disabled:active:scale-100"
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
            </div>
          </div>
        </div>

        <p className="text-muted-foreground/75 hidden text-center text-[11px] sm:block">
          {t.composer.shortcutHint}
        </p>
      </form>

      <AttachmentPreviewDialog
        attachment={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
}
