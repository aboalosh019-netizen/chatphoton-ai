"use client";

import { ExternalLink, FileCode2, FileText, ImageIcon } from "lucide-react";
import Image from "next/image";

import { MarkdownRenderer } from "@/components/chat/markdown-renderer";
import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatFileSize } from "@/lib/chat/conversation-utils";
import type { AttachmentKind } from "@/types/chat";

export interface PreviewableAttachment {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: AttachmentKind;
  readonly previewUrl?: string;
  readonly downloadUrl?: string;
  readonly textExcerpt?: string;
}

function inferCodeLanguage(filename: string, mimeType: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    ts: "ts",
    tsx: "tsx",
    js: "js",
    jsx: "jsx",
    py: "python",
    sql: "sql",
    json: "json",
    md: "markdown",
    csv: "csv",
    yaml: "yaml",
    yml: "yaml",
    toml: "toml",
    html: "html",
    css: "css",
    xml: "xml",
    txt: "text",
  };
  if (map[ext]) return map[ext]!;
  if (mimeType.includes("json")) return "json";
  if (mimeType.includes("markdown")) return "markdown";
  return "text";
}

function isSafeExternalOrBlobUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  if (raw.startsWith("blob:")) return true;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function AttachmentPreviewDialog({
  attachment,
  onClose,
}: {
  readonly attachment: PreviewableAttachment | null;
  readonly onClose: () => void;
}) {
  const { t } = useLocale();

  const safeExternalUrl = isSafeExternalOrBlobUrl(
    attachment?.downloadUrl ?? attachment?.previewUrl,
  )
    ? (attachment?.downloadUrl ?? attachment?.previewUrl)
    : undefined;

  const lang = attachment
    ? inferCodeLanguage(attachment.name, attachment.mimeType)
    : "text";

  return (
    <Dialog open={Boolean(attachment)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88dvh] max-w-2xl overflow-hidden p-4 sm:p-5">
        {attachment && (
          <div className="flex max-h-[80dvh] flex-col gap-3">
            <DialogHeader className="pe-8 text-start">
              <DialogTitle className="flex items-center gap-2 text-sm font-semibold">
                {attachment.kind === "image" ? (
                  <ImageIcon className="text-accent-blue size-4 shrink-0" />
                ) : attachment.kind === "code" ? (
                  <FileCode2 className="text-primary size-4 shrink-0" />
                ) : (
                  <FileText className="text-muted-foreground size-4 shrink-0" />
                )}
                <span dir="auto" className="truncate">
                  {attachment.name}
                </span>
              </DialogTitle>
              <DialogDescription className="font-mono text-xs">
                {attachment.mimeType} · {formatFileSize(attachment.sizeBytes)}
              </DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 overflow-y-auto rounded-xl">
              {attachment.kind === "image" &&
              isSafeExternalOrBlobUrl(attachment.previewUrl) ? (
                <div className="bg-muted/40 border-border flex items-center justify-center overflow-hidden rounded-xl border p-2">
                  <Image
                    src={attachment.previewUrl!}
                    alt={attachment.name}
                    width={960}
                    height={720}
                    unoptimized
                    className="max-h-[60dvh] w-auto rounded-lg object-contain"
                  />
                </div>
              ) : attachment.textExcerpt ? (
                <MarkdownRenderer
                  content={`\`\`\`${lang}\n${attachment.textExcerpt}\n\`\`\``}
                />
              ) : (
                <div className="bg-muted/40 border-border flex flex-col items-center justify-center gap-2 rounded-xl border px-4 py-10 text-center">
                  <FileText className="text-muted-foreground size-8" />
                  <p className="text-muted-foreground max-w-sm text-xs leading-relaxed">
                    {t.composer.noInlinePreview}
                  </p>
                </div>
              )}
            </div>

            {safeExternalUrl && (
              <div className="flex justify-end pt-1">
                <Button variant="outline" size="sm" asChild>
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs"
                  >
                    <ExternalLink className="size-3.5" />
                    <span>{t.composer.openAttachmentExternal}</span>
                  </a>
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
