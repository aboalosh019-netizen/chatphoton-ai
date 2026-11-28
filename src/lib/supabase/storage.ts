import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AIAttachmentPayload } from "@/lib/ai/types";
import {
  buildUserStoragePath,
  isOwnedStoragePath,
  validateBinaryAttachment,
  validateTextAttachment,
} from "@/lib/security/attachment-validator";
import type { Database } from "@/lib/supabase/database.types";
import type { Conversation, MessageAttachment } from "@/types/chat";

export const CHAT_ATTACHMENTS_BUCKET = "chat-attachments";
export const SIGNED_ATTACHMENT_URL_TTL_SECONDS = 60 * 60; // 1 hour

const INLINE_BINARY_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

/**
 * Uploads validated attachment bytes into the private `chat-attachments` bucket
 * under `<userId>/<scope>/<id>-<filename>`. Fails open (returns `null`) if the
 * bucket migration has not been run yet so chat requests never crash.
 */
export async function uploadAttachmentToStorage(
  supabase: SupabaseClient<Database>,
  params: {
    readonly userId: string;
    readonly scopeSegment: string;
    readonly attachmentId: string;
    readonly safeName: string;
    readonly mimeType: string;
    readonly bytes: Uint8Array;
  },
): Promise<{ readonly storagePath: string; readonly signedUrl?: string } | null> {
  const storagePath = buildUserStoragePath(
    params.userId,
    params.scopeSegment,
    params.attachmentId,
    params.safeName,
  );

  try {
    const { error: uploadError } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .upload(storagePath, params.bytes, {
        contentType: params.mimeType,
        cacheControl: "3600",
        upsert: false,
      });

    if (uploadError) {
      return null;
    }

    const { data: signedData } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .createSignedUrl(storagePath, SIGNED_ATTACHMENT_URL_TTL_SECONDS);

    return {
      storagePath,
      signedUrl: signedData?.signedUrl ?? undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Batch-resolves short-lived signed URLs for owned `storagePath` attachments
 * across one or more conversations so image thumbnails and PDF/code downloads
 * work seamlessly after page reload.
 */
export async function hydrateConversationsAttachmentUrls(
  supabase: SupabaseClient<Database>,
  userId: string,
  conversations: readonly Conversation[],
): Promise<Conversation[]> {
  const ownedPaths = new Set<string>();

  for (const conv of conversations) {
    for (const msg of conv.messages) {
      for (const att of msg.attachments ?? []) {
        if (att.storagePath && isOwnedStoragePath(userId, att.storagePath)) {
          ownedPaths.add(att.storagePath);
        }
      }
    }
  }

  if (ownedPaths.size === 0) {
    return [...conversations];
  }

  const signedMap = new Map<string, string>();
  try {
    const { data } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .createSignedUrls(Array.from(ownedPaths), SIGNED_ATTACHMENT_URL_TTL_SECONDS);

    for (const entry of data ?? []) {
      if (entry.path && entry.signedUrl && !entry.error) {
        signedMap.set(entry.path, entry.signedUrl);
      }
    }
  } catch {
    return [...conversations];
  }

  if (signedMap.size === 0) {
    return [...conversations];
  }

  return conversations.map((conv) => ({
    ...conv,
    messages: conv.messages.map((msg) => {
      if (!msg.attachments || msg.attachments.length === 0) return msg;
      const hydratedAttachments: MessageAttachment[] = msg.attachments.map(
        (att) => {
          const signedUrl = att.storagePath
            ? signedMap.get(att.storagePath)
            : undefined;
          if (!signedUrl) return att;
          return {
            ...att,
            ...(att.kind === "image" ? { previewUrl: signedUrl } : {}),
            downloadUrl: signedUrl,
          };
        },
      );
      return { ...msg, attachments: hydratedAttachments };
    }),
  }));
}

/**
 * Re-hydrates an owned attachment from Supabase Storage into an `AIAttachmentPayload`
 * so multi-turn follow-ups and `Regenerate` retain full multimodal context.
 */
export async function rehydrateStoredAttachmentForAI(
  supabase: SupabaseClient<Database>,
  userId: string,
  meta: {
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly kind: "image" | "document" | "code";
    readonly storagePath: string;
  },
): Promise<AIAttachmentPayload | null> {
  if (!isOwnedStoragePath(userId, meta.storagePath)) {
    return null;
  }

  try {
    const { data: blob, error } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .download(meta.storagePath);

    if (error || !blob) return null;

    const arrayBuf = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);

    if (INLINE_BINARY_MIMES.has(meta.mimeType.toLowerCase())) {
      const checked = validateBinaryAttachment({ name: meta.name, bytes });
      if (!checked.ok) return null;
      return {
        id: meta.id,
        name: checked.attachment.safeName,
        mimeType: checked.attachment.mimeType,
        sizeBytes: checked.attachment.sizeBytes,
        kind: checked.attachment.kind,
        dataBase64: checked.attachment.dataBase64,
      };
    }

    const decodedText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const checkedText = validateTextAttachment({
      name: meta.name,
      declaredMime: meta.mimeType,
      textContent: decodedText,
    });
    if (!checkedText.ok) return null;

    return {
      id: meta.id,
      name: checkedText.attachment.safeName,
      mimeType: checkedText.attachment.mimeType,
      sizeBytes: checkedText.attachment.sizeBytes,
      kind: checkedText.attachment.kind,
      textContent: checkedText.attachment.textContent,
    };
  } catch {
    return null;
  }
}
