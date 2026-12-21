"use client";

import {
  AlertTriangle,
  ArrowDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  Info,
  OctagonAlert,
  RotateCcw,
  X,
} from "lucide-react";
import { memo, useState } from "react";
import { toast } from "sonner";

import { AttachmentChip } from "@/components/chat/attachment-chip";
import {
  AttachmentPreviewDialog,
  type PreviewableAttachment,
} from "@/components/chat/attachment-preview-dialog";
import { MarkdownRenderer } from "@/components/chat/markdown-renderer";
import { ConnectedProposalCards } from "@/components/connectors/connected-proposal-cards";
import { collectProposalSeeds } from "@/components/connectors/proposal-data";
import {
  GroundingCitationsBar,
  ToolActivityTrace,
} from "@/components/chat/tool-activity";
import { ModelSelector } from "@/components/chat/model-selector";
import { useLocale } from "@/components/providers/locale-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  PlanBadge,
  RedeemCodeForm,
} from "@/components/settings/usage-meter-card";
import { NexaLogo } from "@/components/sidebar/nexa-logo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getModelById,
  DEFAULT_MODEL_ID,
  type VerifiedModelId,
} from "@/config/models";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { cn, formatDistanceToNow } from "@/lib/utils";
import type { ChatMessage, WorkspaceBanner } from "@/types/chat";

export function StreamingIndicator({ label }: { readonly label: string }) {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-2 text-xs">
      <span className="cp-photon-dot" aria-hidden="true" />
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
            <RedeemCodeForm compact onRedeemed={onDismiss} />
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
      className="bg-card/95 border-border hover:bg-accent/70 hover:border-foreground/15 shadow-raised absolute start-1/2 bottom-4 z-10 h-8 -translate-x-1/2 gap-1.5 rounded-full px-3 text-xs transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] rtl:translate-x-1/2"
    >
      <ArrowDown className="size-3.5" />
      <span>{t.chat.scrollToBottom}</span>
    </Button>
  );
}

function getActiveVersion(message: ChatMessage) {
  if (message.versions && message.versions.length > 0) {
    const index = message.activeVersionIndex ?? 0;
    return message.versions[index];
  }
  return null;
}

function getActiveContent(message: ChatMessage): string {
  const activeVersion = getActiveVersion(message);
  return activeVersion?.content ?? message.content;
}

function getActiveModelId(message: ChatMessage): string | undefined {
  const activeVersion = getActiveVersion(message);
  return activeVersion?.modelId ?? message.modelId;
}

function getActiveStatus(message: ChatMessage) {
  const activeVersion = getActiveVersion(message);
  return activeVersion?.status ?? message.status;
}

function getActiveErrorMessage(message: ChatMessage) {
  const activeVersion = getActiveVersion(message);
  return activeVersion?.errorMessage ?? message.errorMessage;
}

function getActiveToolInvocations(message: ChatMessage) {
  const activeVersion = getActiveVersion(message);
  return activeVersion?.toolInvocations ?? message.toolInvocations;
}

function getActiveCitations(message: ChatMessage) {
  const activeVersion = getActiveVersion(message);
  return activeVersion?.citations ?? message.citations;
}

function formatVersionTime(dateString: string, locale: "en" | "ar"): string {
  try {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return "";
    return formatDistanceToNow(date, locale);
  } catch {
    return "";
  }
}

interface MessageBubbleProps {
  readonly message: ChatMessage;
  readonly canRegenerate?: boolean;
  readonly onRegenerate?: () => void;
  readonly onRetryWithModel?: (modelId: string) => void;
  readonly onSelectVersion?: (versionIndex: number) => void;
  readonly onPreviewCodeBlock?: (code: string, language: string) => void;
  readonly isStreaming?: boolean;
}

function MessageBubbleImpl({
  message,
  canRegenerate = false,
  onRetryWithModel,
  onSelectVersion,
  onPreviewCodeBlock,
  isStreaming = false,
}: MessageBubbleProps) {
  const { t, locale } = useLocale();
  const [copied, setCopied] = useState(false);
  const [previewAttachment, setPreviewAttachment] =
    useState<PreviewableAttachment | null>(null);
  const [retryDropdownOpen, setRetryDropdownOpen] = useState(false);
  // Decided once at mount so a later transition to streaming never re-runs the entrance animation.
  const [animateOnMount] = useState(() => message.status === "streaming");

  const activeVersion = getActiveVersion(message);
  const hasVersions = message.versions && message.versions.length > 1;
  const versionCount = message.versions?.length ?? 0;
  const activeIndex = message.activeVersionIndex ?? 0;
  const content = getActiveContent(message);
  const modelId = getActiveModelId(message);
  const status = getActiveStatus(message);
  const errorMessage = getActiveErrorMessage(message);
  const toolInvocations = getActiveToolInvocations(message);
  const citations = getActiveCitations(message);
  const model = getModelById(modelId);

  async function handleCopy() {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      toast.success(t.chat.copiedToast);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard errors in restricted environments.
    }
  }

  function handleVersionChange(delta: number) {
    if (!onSelectVersion || !hasVersions) return;
    const nextIndex = Math.max(
      0,
      Math.min(versionCount - 1, activeIndex + delta),
    );
    if (nextIndex !== activeIndex) {
      onSelectVersion(nextIndex);
    }
  }

  function handleRetryWithModel(modelId: string) {
    if (onRetryWithModel) {
      onRetryWithModel(modelId);
    }
    setRetryDropdownOpen(false);
  }

  const currentModelId = modelId ?? DEFAULT_MODEL_ID;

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
            <div className="bg-secondary text-secondary-foreground border-border shadow-[inset_0_1px_0_var(--surface-highlight),var(--elevation-1)] max-w-[90%] rounded-2xl rounded-ee-md border px-4 py-3 sm:max-w-[78%]">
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
                className="hover:text-foreground focus-visible:ring-ring/60 -m-1 inline-flex size-9 items-center justify-center gap-1 rounded-md p-2 opacity-100 transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 group-focus-within:opacity-100 sm:size-7 sm:p-1.5 md:opacity-0 md:group-hover:opacity-100"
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

  const showFooterActions =
    status !== "streaming" && (Boolean(content) || canRegenerate);
  const canRetry = !isStreaming && status !== "streaming";

  return (
    <article
      className={cn(
        "group flex items-start gap-3",
        animateOnMount && "cp-message-enter",
      )}
    >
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

        {hasVersions && (
          <div
            className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
            role="group"
            aria-label={t.chat.versionSwitcher}
          >
            <span className="font-mono tabular-nums shrink-0">
              {activeIndex + 1} / {versionCount}
            </span>
            <button
              type="button"
              onClick={() => handleVersionChange(-1)}
              disabled={activeIndex === 0}
              aria-label={t.chat.versionSwitcher}
              className="text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed inline-flex items-center justify-center size-9 sm:size-7 rounded transition-colors shrink-0"
            >
              <ChevronLeft className="size-3.5 rtl:rotate-180" />
            </button>
            <button
              type="button"
              onClick={() => handleVersionChange(1)}
              disabled={activeIndex >= versionCount - 1}
              aria-label={t.chat.versionSwitcher}
              className="text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed inline-flex items-center justify-center size-9 sm:size-7 rounded transition-colors shrink-0"
            >
              <ChevronRight className="size-3.5 rtl:rotate-180" />
            </button>
            {activeVersion && (
              <span className="hidden sm:inline-flex bg-muted/50 rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground whitespace-nowrap shrink-0 truncate max-w-[120px]">
                {t.chat.versionModelBadge
                  .replace("{model}", activeVersion.modelId)
                  .replace(
                    "{time}",
                    formatVersionTime(activeVersion.createdAt, locale),
                  )}
              </span>
            )}
          </div>
        )}

        {toolInvocations && toolInvocations.length > 0 && (
          <ToolActivityTrace invocations={toolInvocations} />
        )}

        {toolInvocations && collectProposalSeeds(toolInvocations).length > 0 && (
          <ConnectedProposalCards invocations={toolInvocations} />
        )}

        {content ? (
          <MarkdownRenderer
            content={content}
            onPreviewCodeBlock={onPreviewCodeBlock}
          />
        ) : null}

        {citations && citations.length > 0 && (
          <GroundingCitationsBar citations={citations} />
        )}

        {status === "streaming" && (
          <StreamingIndicator label={t.chat.streamingLabel} />
        )}

        {status === "error" && errorMessage && (
          <p className="text-destructive text-xs">{errorMessage}</p>
        )}

        {showFooterActions && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {content && (
              <button
                type="button"
                onClick={handleCopy}
                aria-label={t.chat.copyMessage}
                className="text-muted-foreground hover:bg-muted/70 hover:text-foreground inline-flex min-h-9 items-center gap-1 rounded-md px-2 py-0.5 text-xs transition-colors sm:min-h-7"
              >
                {copied ? (
                  <Check className="text-success size-3.5" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                <span>{t.chat.copyMessage}</span>
              </button>
            )}

            {canRegenerate && canRetry && onRetryWithModel && (
              <DropdownMenu
                open={retryDropdownOpen}
                onOpenChange={setRetryDropdownOpen}
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={t.chat.retryWithModel}
                    aria-expanded={retryDropdownOpen}
                    className="text-muted-foreground hover:bg-muted/70 hover:text-foreground inline-flex min-h-9 items-center gap-1 rounded-md px-2 py-0.5 text-xs transition-colors sm:min-h-7"
                  >
                    <RotateCcw className="size-3.5" />
                    <span>{t.chat.retryWithModel}</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 p-1">
                  <DropdownMenuItem
                    onSelect={() => handleRetryWithModel(currentModelId)}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5"
                  >
                    <span className="text-xs font-medium text-foreground">
                      {t.chat.sameModel.replace("{model}", model.shortLabel)}
                    </span>
                    <Check
                      className="text-primary size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                  </DropdownMenuItem>
                  <ModelSelector
                    value={currentModelId as VerifiedModelId}
                    onChange={handleRetryWithModel}
                    variant="retry-popover"
                    align="end"
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/**
 * Memoized so settled messages skip re-render (and markdown re-parse) while another message streams.
 * `onRetryWithModel` / `onSelectVersion` are inline closures over the message and conversation ids
 * (constant for a given bubble), so they are intentionally excluded from the comparison.
 */
export const MessageBubble = memo(
  MessageBubbleImpl,
  (prev, next) =>
    prev.message === next.message &&
    prev.canRegenerate === next.canRegenerate &&
    prev.isStreaming === next.isStreaming &&
    prev.onRegenerate === next.onRegenerate &&
    prev.onPreviewCodeBlock === next.onPreviewCodeBlock,
);
