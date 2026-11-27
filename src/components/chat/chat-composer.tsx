"use client";

import { ArrowUp, Paperclip, Square } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { AttachmentChip } from "@/components/chat/attachment-chip";
import { ModelSelector } from "@/components/chat/model-selector";
import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";

const ACCEPTED_FILE_TYPES =
  "image/png,image/jpeg,image/webp,image/gif,application/pdf,.txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.py,.sql,.yaml,.yml,.toml,.html,.css";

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
    selectedModelId,
    setSelectedModelId,
    isStreaming,
    preferences,
    sendMessage,
    stopGeneration,
  } = useNexaWorkspace();

  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  return (
    <div
      className={cn(
        "w-full",
        layoutMode === "docked" &&
          "bg-background/95 pb-safe px-3 pt-2 pb-3 sm:px-6",
      )}
    >
      <form
        onSubmit={handleSubmit}
        className="mx-auto flex w-full max-w-3xl flex-col gap-1.5"
      >
        <div className="bg-card border-border focus-within:border-ring/70 shadow-raised flex flex-col rounded-2xl border p-2.5 transition-colors">
          {/* Attachment preview chips */}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2 px-1 pt-0.5">
              {attachments.map((item) => (
                <AttachmentChip
                  key={item.id}
                  name={item.name}
                  sizeBytes={item.sizeBytes}
                  kind={item.kind}
                  previewUrl={item.previewUrl}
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
            className="placeholder:text-muted-foreground max-h-50 min-h-11 w-full resize-none bg-transparent px-2 py-1.5 text-sm leading-relaxed text-foreground outline-none focus-visible:outline-none"
          />

          {/* Bottom composer toolbar */}
          <div className="mt-1 flex items-center justify-between gap-2 px-1">
            <div className="flex min-w-0 items-center gap-1.5">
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
                className="text-muted-foreground hover:text-foreground size-8 rounded-full"
              >
                <Paperclip className="size-4" />
              </Button>

              <ModelSelector
                value={selectedModelId}
                onChange={setSelectedModelId}
                variant="composer"
                align="start"
              />
            </div>

            {isStreaming ? (
              <Button
                type="button"
                variant="secondary"
                size="icon"
                onClick={stopGeneration}
                aria-label={t.composer.stop}
                title={t.composer.stop}
                className="border-border size-8 rounded-full border"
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
                className="size-8 rounded-full shadow-subtle"
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
          </div>
        </div>

        <p className="text-muted-foreground/75 hidden text-center text-[11px] sm:block">
          {t.composer.shortcutHint}
        </p>
      </form>
    </div>
  );
}
