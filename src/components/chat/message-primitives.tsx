"use client";

import {
  AlertTriangle,
  ArrowDown,
  Check,
  Copy,
  Crown,
  Info,
  OctagonAlert,
  RotateCcw,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AttachmentChip } from "@/components/chat/attachment-chip";
import {
  AttachmentPreviewDialog,
  type PreviewableAttachment,
} from "@/components/chat/attachment-preview-dialog";
import { MarkdownRenderer } from "@/components/chat/markdown-renderer";
import {
  GroundingCitationsBar,
  ToolActivityTrace,
} from "@/components/chat/tool-activity";
import { useLocale } from "@/components/providers/locale-provider";
import {
  PlanBadge,
  RedeemCodeForm,
} from "@/components/settings/usage-meter-card";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getModelById } from "@/config/models";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn } from "@/lib/utils";
import type { ChatMessage, WorkspaceBanner } from "@/types/chat";

export function StreamingIndicator({ label }: { readonly label: string }) {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-2 text-xs">
      <span className="inline-flex items-center gap-1" aria-hidden="true">
        <span className="bg-primary size-1.5 animate-pulse rounded-full" />
        <span className="bg-accent-blue size-1.5 animate-pulse rounded-full [animation-delay:150ms]" />
        <span className="bg-primary size-1.5 animate-pulse rounded-full [animation-delay:300ms]" />
      </span>
      <span>{label}</span>
    </span>
  );
}

export function MessageSkeletonList() {
  return (
    <div
      aria-busy="true"
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6"
    >
      <div className="ms-auto flex w-2/3 max-w-sm flex-col items-end gap-2">
        <Skeleton className="h-11 w-full rounded-2xl" />
      </div>
      <div className="flex items-start gap-3">
        <Skeleton className="size-8 shrink-0 rounded-xl" />
        <div className="flex flex-1 flex-col gap-2.5 pt-1">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

export function WorkspaceNoticeBanner({
  banner,
  onAction,
  onDismiss,
}: {
  readonly banner: WorkspaceBanner;
  readonly onAction?: () => void;
  readonly onDismiss: () => void;
}) {
  const { t } = useLocale();
  const { accountUsage } = useNexaWorkspace();

  if (banner.upgradeMeta) {
    const showRedeemInline = accountUsage.plan !== "pro";
    return (
      <div
        role="status"
        className="bg-card border-primary/35 shadow-raised space-y-3 rounded-2xl border p-4 text-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="bg-primary/15 text-primary mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg">
              <Crown className="size-4" />
            </span>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-foreground">
                  {banner.title}
                </p>
                <PlanBadge plan={accountUsage.plan} />
              </div>
              <p className="text-muted-foreground leading-relaxed">
                {banner.description}
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onDismiss}
            aria-label={t.chat.dismissBanner}
            className="text-muted-foreground hover:text-foreground size-7 shrink-0"
          >
            <X className="size-3.5" />
          </Button>
        </div>

        {showRedeemInline && (
          <div className="border-border border-t pt-3">
            <RedeemCodeForm compact onRedeemed={() => onDismiss()} />
          </div>
        )}

        {banner.actionLabel && onAction && (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onAction}
              className="h-7 px-3 text-xs"
            >
              {banner.actionLabel}
            </Button>
          </div>
        )}
      </div>
    );
  }

  const toneStyles =
    banner.tone === "error"
      ? "border-destructive/40 bg-destructive/10 text-foreground"
      : banner.tone === "warning"
        ? "border-warning/40 bg-warning/10 text-foreground"
        : "border-accent-blue/35 bg-card text-foreground";

  const Icon =
    banner.tone === "error"
      ? OctagonAlert
      : banner.tone === "warning"
        ? AlertTriangle
        : Info;

  const iconColor =
    banner.tone === "error"
      ? "text-destructive"
      : banner.tone === "warning"
        ? "text-warning"
        : "text-accent-blue";

  return (
    <div
      role={banner.tone === "error" ? "alert" : "status"}
      className={cn(
        "shadow-subtle flex items-start gap-3 rounded-xl border p-3.5 text-xs",
        toneStyles,
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", iconColor)} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="space-y-0.5">
          <p className="font-medium">{banner.title}</p>
          <p className="text-muted-foreground leading-relaxed">
            {banner.description}
          </p>
        </div>
        {banner.actionLabel && onAction && (
          <div className="pt-0.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onAction}
              className="h-7 px-2.5 text-xs"
            >
              {banner.actionLabel}
            </Button>
          </div>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onDismiss}
        aria-label={t.chat.dismissBanner}
        className="text-muted-foreground hover:text-foreground size-7 shrink-0"
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}

export function ScrollToBottomButton({
  visible,
  onClick,
}: {
  readonly visible: boolean;
  readonly onClick: () => void;
}) {
  const { t } = useLocale();
  if (!visible) return null;

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={onClick}
      aria-label={t.chat.scrollToBottom}
      className="bg-card/95 border-border shadow-raised absolute start-1/2 bottom-4 z-10 h-8 -translate-x-1/2 gap-1.5 rounded-full px-3 text-xs rtl:translate-x-1/2"
    >
      <ArrowDown className="size-3.5" />
      <span>{t.chat.scrollToBottom}</span>
    </Button>
  );
}

export function MessageBubble({
  message,
  canRegenerate = false,
  onRegenerate,
  onPreviewCodeBlock,
}: {
  readonly message: ChatMessage;
  readonly canRegenerate?: boolean;
  readonly onRegenerate?: () => void;
  readonly onPreviewCodeBlock?: (code: string, language: string) => void;
}) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);
  const [previewAttachment, setPreviewAttachment] =
    useState<PreviewableAttachment | null>(null);

  async function handleCopy() {
    if (!message.content) return;
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      toast.success(t.chat.copiedToast);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard errors in restricted environments.
    }
  }

  if (message.role === "user") {
    return (
      <>
        <article className="group flex flex-col items-end gap-1.5">
          {message.attachments && message.attachments.length > 0 && (
            <div className="flex max-w-[92%] flex-wrap justify-end gap-2 sm:max-w-[78%]">
              {message.attachments.map((att) => (
                <AttachmentChip
                  key={att.id}
                  name={att.name}
                  mimeType={att.mimeType}
                  sizeBytes={att.sizeBytes}
                  kind={att.kind}
                  previewUrl={att.previewUrl}
                  variant="message"
                  onPreview={() =>
                    setPreviewAttachment({
                      name: att.name,
                      mimeType: att.mimeType,
                      sizeBytes: att.sizeBytes,
                      kind: att.kind,
                      previewUrl: att.previewUrl,
                      downloadUrl: att.downloadUrl,
                      textExcerpt: att.textExcerpt,
                    })
                  }
                />
              ))}
            </div>
          )}

          {message.content && (
            <div className="bg-secondary text-secondary-foreground border-border max-w-[90%] rounded-2xl rounded-ee-md border px-4 py-2.5 sm:max-w-[78%]">
              <p
                dir="auto"
                className="text-sm leading-relaxed break-words whitespace-pre-wrap"
              >
                {message.content}
              </p>
            </div>
          )}

          <div className="text-muted-foreground flex items-center gap-2 px-1 text-[11px]">
            {message.status === "queued-local" && (
              <span className="bg-muted border-border rounded-full border px-2 py-0.5 text-[10px]">
                {t.chat.queuedLocalBadge}
              </span>
            )}
            {message.content && (
              <button
                type="button"
                onClick={handleCopy}
                aria-label={t.chat.copyMessage}
                className="hover:text-foreground inline-flex items-center gap-1 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100"
              >
                {copied ? (
                  <Check className="text-success size-3" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            )}
          </div>
        </article>

        <AttachmentPreviewDialog
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
        />
      </>
    );
  }

  const model = getModelById(message.modelId);
  const showFooterActions =
    message.status !== "streaming" &&
    (Boolean(message.content) || canRegenerate);

  return (
    <article className="group flex items-start gap-3">
      <NexaLogo showWordmark={false} size="sm" className="mt-0.5 shrink-0" />

      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            {t.chat.assistant}
          </span>
          <span className="bg-muted text-muted-foreground rounded-md px-1.5 py-0.5 font-mono text-[10px]">
            {model.shortLabel}
          </span>
        </div>

        {message.toolInvocations && message.toolInvocations.length > 0 && (
          <ToolActivityTrace invocations={message.toolInvocations} />
        )}

        {message.content ? (
          <MarkdownRenderer content={message.content} onPreviewCodeBlock={onPreviewCodeBlock} />
        ) : null}

        {message.citations && message.citations.length > 0 && (
          <GroundingCitationsBar citations={message.citations} />
        )}

        {message.status === "streaming" && (
          <StreamingIndicator label={t.chat.streamingLabel} />
        )}

        {message.status === "error" && message.errorMessage && (
          <p className="text-destructive text-xs">{message.errorMessage}</p>
        )}

        {showFooterActions && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {message.content && (
              <button
                type="button"
                onClick={handleCopy}
                aria-label={t.chat.copyMessage}
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors"
              >
                {copied ? (
                  <Check className="text-success size-3.5" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                <span>{t.chat.copyMessage}</span>
              </button>
            )}

            {canRegenerate && onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                aria-label={t.chat.regenerateResponse}
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors"
              >
                <RotateCcw className="size-3.5" />
                <span>{t.chat.regenerateResponse}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
