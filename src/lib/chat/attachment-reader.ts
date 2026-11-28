import type { ComposerAttachment } from "@/types/chat";

export interface SerializedChatAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: "image" | "document" | "code";
  readonly storagePath?: string;
  readonly dataBase64?: string;
  readonly textContent?: string;
}

const INLINE_BINARY_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(""));
}

/**
 * Encodes validated `ComposerAttachment` items on the client strictly as inert
 * base64 data (for images/PDFs) or bounded UTF-8 text (for code/markdown/csv/txt).
 * Files are never executed (AGENTS.md Rule 3).
 */
export async function encodeComposerAttachments(
  attachments: readonly ComposerAttachment[],
): Promise<SerializedChatAttachment[]> {
  const results: SerializedChatAttachment[] = [];

  for (const item of attachments) {
    const base: SerializedChatAttachment = {
      id: item.id,
      name: item.name,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      kind: item.kind,
      ...(item.storagePath ? { storagePath: item.storagePath } : {}),
    };

    if (!item.file) {
      results.push(
        item.textExcerpt
          ? { ...base, textContent: item.textExcerpt }
          : base,
      );
      continue;
    }

    const mime = item.mimeType.toLowerCase();
    if (INLINE_BINARY_MIMES.has(mime)) {
      const buf = await item.file.arrayBuffer();
      results.push({
        ...base,
        dataBase64: arrayBufferToBase64(buf),
      });
      continue;
    }

    const rawText = await item.file.text();
    results.push({
      ...base,
      textContent: rawText.slice(0, 180_000),
    });
  }

  return results;
}
