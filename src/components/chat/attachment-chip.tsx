"use client";

import { FileCode2, FileText, ImageIcon, X } from "lucide-react";
import Image from "next/image";

import { useLocale } from "@/components/providers/locale-provider";
import { formatFileSize } from "@/lib/chat/conversation-utils";
import { cn } from "@/lib/utils";
import type { AttachmentKind } from "@/types/chat";

interface AttachmentChipProps {
  readonly name: string;
  readonly mimeType?: string;
  readonly sizeBytes: number;
  readonly kind: AttachmentKind;
  readonly previewUrl?: string;
  readonly variant?: "composer" | "message";
  readonly onPreview?: () => void;
  readonly onRemove?: () => void;
}

function KindIcon({ kind }: { readonly kind: AttachmentKind }) {
  if (kind === "image") {
    return <ImageIcon className="text-accent-blue size-4 shrink-0" />;
  }
  if (kind === "code") {
    return <FileCode2 className="text-primary size-4 shrink-0" />;
  }
  return <FileText className="text-muted-foreground size-4 shrink-0" />;
}

function formatTypeBadge(name: string, mimeType?: string): string {
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < name.length - 1) {
    return name.slice(dotIdx + 1).toUpperCase().slice(0, 6);
  }
  if (mimeType?.includes("pdf")) return "PDF";
  if (mimeType?.startsWith("image/")) {
    return mimeType.slice(6).toUpperCase().slice(0, 5);
  }
  return "FILE";
}

export function AttachmentChip({
  name,
  mimeType,
  sizeBytes,
  kind,
  previewUrl,
  variant = "composer",
  onPreview,
  onRemove,
}: AttachmentChipProps) {
  const { t } = useLocale();
  const badge = formatTypeBadge(name, mimeType);

  if (variant === "message" && kind === "image" && previewUrl) {
    return (
      <button
        type="button"
        onClick={onPreview}
        aria-label={`${t.composer.previewAttachment}: ${name}`}
        className="border-border bg-card hover:border-ring/60 group relative overflow-hidden rounded-2xl border transition-colors"
      >
        <Image
          src={previewUrl}
          alt={name}
          width={220}
          height={160}
          unoptimized
          className="max-h-44 w-auto max-w-56 object-cover"
        />
        <span className="bg-background/85 text-foreground absolute inset-x-1.5 bottom-1.5 truncate rounded-md px-1.5 py-0.5 text-start text-[10px] font-medium opacity-0 transition-opacity group-hover:opacity-100">
          {name}
        </span>
      </button>
    );
  }

  return (
    <div
      className={cn(
        "bg-muted/70 border-border group relative inline-flex max-w-60 items-center gap-2 rounded-xl border p-1.5 pe-2.5 text-xs",
        onPreview && "hover:bg-muted transition-colors",
      )}
    >
      <button
        type="button"
        disabled={!onPreview}
        onClick={onPreview}
        aria-label={onPreview ? `${t.composer.previewAttachment}: ${name}` : undefined}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 text-start",
          !onPreview && "cursor-default",
        )}
      >
        {previewUrl && kind === "image" ? (
          <Image
            src={previewUrl}
            alt={name}
            width={34}
            height={34}
            unoptimized
            className="border-border size-8.5 shrink-0 rounded-lg border object-cover"
          />
        ) : (
          <span className="bg-background border-border flex size-8.5 shrink-0 items-center justify-center rounded-lg border">
            <KindIcon kind={kind} />
          </span>
        )}

        <div className="min-w-0 flex-1">
          <p dir="auto" className="truncate font-medium text-foreground">
            {name}
          </p>
          <p className="text-muted-foreground flex items-center gap-1 font-mono text-[10px]">
            <span>{badge}</span>
            <span>·</span>
            <span>{formatFileSize(sizeBytes)}</span>
          </p>
        </div>
      </button>

      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${t.composer.removeAttachment}: ${name}`}
          className="text-muted-foreground hover:bg-background hover:text-foreground ms-0.5 rounded-full p-1 transition-colors"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
