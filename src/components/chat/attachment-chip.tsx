"use client";

import { FileCode2, FileText, ImageIcon, X } from "lucide-react";
import Image from "next/image";

import { useLocale } from "@/components/providers/locale-provider";
import { formatFileSize } from "@/lib/chat/conversation-utils";
import type { AttachmentKind } from "@/types/chat";

interface AttachmentChipProps {
  readonly name: string;
  readonly sizeBytes: number;
  readonly kind: AttachmentKind;
  readonly previewUrl?: string;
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

export function AttachmentChip({
  name,
  sizeBytes,
  kind,
  previewUrl,
  onRemove,
}: AttachmentChipProps) {
  const { t } = useLocale();

  return (
    <div className="bg-muted/70 border-border group relative inline-flex max-w-56 items-center gap-2 rounded-xl border p-1.5 pe-2.5 text-xs">
      {previewUrl && kind === "image" ? (
        <Image
          src={previewUrl}
          alt={name}
          width={32}
          height={32}
          unoptimized
          className="border-border size-8 shrink-0 rounded-lg border object-cover"
        />
      ) : (
        <span className="bg-background border-border flex size-8 shrink-0 items-center justify-center rounded-lg border">
          <KindIcon kind={kind} />
        </span>
      )}

      <div className="min-w-0 flex-1">
        <p dir="auto" className="truncate font-medium text-foreground">
          {name}
        </p>
        <p className="text-muted-foreground font-mono text-[10px]">
          {formatFileSize(sizeBytes)}
        </p>
      </div>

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
