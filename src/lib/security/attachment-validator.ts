import "server-only";

import { MAX_ATTACHMENT_BYTES } from "@/lib/chat/conversation-utils";
import type { AttachmentKind } from "@/types/chat";

export const MAX_TEXT_ATTACHMENT_CHARS = 180_000;
export const MAX_STORED_TEXT_EXCERPT_CHARS = 6_000;

const BLOCKED_SERVER_EXTENSIONS = new Set([
  ".exe",
  ".bat",
  ".cmd",
  ".sh",
  ".apk",
  ".msi",
  ".dll",
  ".so",
  ".dylib",
  ".jar",
  ".com",
  ".scr",
  ".ps1",
  ".vbs",
  ".app",
  ".bin",
]);

const EXTENSION_TO_TEXT_META: Readonly<
  Record<string, { readonly mimeType: string; readonly kind: "document" | "code" }>
> = {
  ".txt": { mimeType: "text/plain", kind: "document" },
  ".md": { mimeType: "text/markdown", kind: "document" },
  ".csv": { mimeType: "text/csv", kind: "document" },
  ".json": { mimeType: "application/json", kind: "code" },
  ".ts": { mimeType: "text/typescript", kind: "code" },
  ".tsx": { mimeType: "text/typescript", kind: "code" },
  ".js": { mimeType: "text/javascript", kind: "code" },
  ".jsx": { mimeType: "text/javascript", kind: "code" },
  ".py": { mimeType: "text/plain", kind: "code" },
  ".sql": { mimeType: "text/plain", kind: "code" },
  ".yaml": { mimeType: "text/plain", kind: "code" },
  ".yml": { mimeType: "text/plain", kind: "code" },
  ".toml": { mimeType: "text/plain", kind: "code" },
  ".html": { mimeType: "text/html", kind: "code" },
  ".css": { mimeType: "text/css", kind: "code" },
  ".xml": { mimeType: "text/xml", kind: "code" },
};

const ALLOWED_TEXT_MIMES: Readonly<Record<string, "document" | "code">> = {
  "text/plain": "document",
  "text/markdown": "document",
  "text/csv": "document",
  "application/json": "code",
  "text/javascript": "code",
  "application/javascript": "code",
  "text/typescript": "code",
  "text/html": "code",
  "text/css": "code",
  "text/xml": "code",
  "application/xml": "code",
};

export type ServerAttachmentErrorCode =
  | "BLOCKED_EXTENSION"
  | "EMPTY_ATTACHMENT"
  | "FILE_TOO_LARGE"
  | "INVALID_MAGIC_BYTES"
  | "BINARY_DISGUISED_AS_TEXT"
  | "UNSUPPORTED_TYPE"
  | "INVALID_STORAGE_PATH";

export type ValidatedServerAttachment = {
  readonly safeName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: AttachmentKind;
  readonly bytes: Uint8Array;
  readonly dataBase64?: string;
  readonly textContent?: string;
  readonly textExcerpt?: string;
};

export type ServerAttachmentValidationResult =
  | { readonly ok: true; readonly attachment: ValidatedServerAttachment }
  | {
      readonly ok: false;
      readonly code: ServerAttachmentErrorCode;
      readonly message: string;
    };

function getLowerExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  if (idx <= 0 || idx === filename.length - 1) return "";
  return filename.slice(idx).toLowerCase();
}

/**
 * Strips path separators, traversal sequences, control characters, and reserved
 * shell/URL symbols so filenames are safe for PostgreSQL JSONB and Storage keys.
 */
export function sanitizeAttachmentFilename(rawName: string): string {
  const base = rawName
    .replace(/\\/g, "/")
    .split("/")
    .pop() ?? "attachment";

  const cleaned = base
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\.\.+/g, ".")
    .replace(/[^A-Za-z0-9._\-\u0600-\u06FF ]/g, "_")
    .trim();

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "attachment";
  }

  return cleaned.length > 120 ? cleaned.slice(-120) : cleaned;
}

/**
 * Builds an RLS-compliant Supabase Storage object key scoped under `<userId>/`.
 */
export function buildUserStoragePath(
  userId: string,
  scopeSegment: string,
  attachmentId: string,
  rawFilename: string,
): string {
  const safeScope = scopeSegment.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "chat";
  const safeId = attachmentId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48) || "att";
  // Storage object keys use ASCII-safe characters for universal S3/Supabase compatibility.
  const asciiName = sanitizeAttachmentFilename(rawFilename)
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/_+/g, "_");
  return `${userId}/${safeScope}/${safeId}-${asciiName || "file"}`;
}

/**
 * Verifies that a storage path strictly belongs to `userId` with no `..` segments.
 */
export function isOwnedStoragePath(userId: string, storagePath: string): boolean {
  if (!userId || !storagePath) return false;
  if (storagePath.includes("..") || storagePath.includes("\\") || storagePath.startsWith("/")) {
    return false;
  }
  const segments = storagePath.split("/");
  if (segments.length < 2) return false;
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === "..")) {
    return false;
  }
  return segments[0] === userId;
}

/**
 * Inspects binary magic numbers (file headers) to verify genuine image/PDF files
 * and block executable binaries (`MZ` PE, ELF, Mach-O) regardless of extension.
 */
export function sniffBinaryMimeType(
  bytes: Uint8Array,
):
  | { readonly kind: "image"; readonly mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp" }
  | { readonly kind: "document"; readonly mimeType: "application/pdf" }
  | { readonly kind: "executable" }
  | null {
  if (bytes.length < 4) return null;

  // Windows PE/MZ executable: 4D 5A ("MZ")
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) {
    return { kind: "executable" };
  }

  // Linux ELF binary: 7F 45 4C 46 ("\x7FELF")
  if (
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return { kind: "executable" };
  }

  // Mach-O binary headers
  if (
    (bytes[0] === 0xfe && bytes[1] === 0xed && bytes[2] === 0xfa && (bytes[3] === 0xce || bytes[3] === 0xcf)) ||
    (bytes[3] === 0xfe && bytes[2] === 0xed && bytes[1] === 0xfa && (bytes[0] === 0xce || bytes[0] === 0xcf))
  ) {
    return { kind: "executable" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { kind: "image", mimeType: "image/png" };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { kind: "image", mimeType: "image/jpeg" };
  }

  // GIF87a / GIF89a: 47 49 46 38 (37|39) 61
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { kind: "image", mimeType: "image/gif" };
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { kind: "image", mimeType: "image/webp" };
  }

  // PDF: "%PDF-" (25 50 44 46 2D)
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return { kind: "document", mimeType: "application/pdf" };
  }

  return null;
}

export function validateBinaryAttachment(params: {
  readonly name: string;
  readonly bytes: Uint8Array;
}): ServerAttachmentValidationResult {
  const safeName = sanitizeAttachmentFilename(params.name);
  const ext = getLowerExtension(safeName);

  if (BLOCKED_SERVER_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      code: "BLOCKED_EXTENSION",
      message: "Executable and binary archive files are blocked for security.",
    };
  }

  if (params.bytes.byteLength === 0) {
    return {
      ok: false,
      code: "EMPTY_ATTACHMENT",
      message: "Attachment payload cannot be empty.",
    };
  }

  if (params.bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      code: "FILE_TOO_LARGE",
      message: "Attachment exceeds the 10 MB size limit.",
    };
  }

  const sniffed = sniffBinaryMimeType(params.bytes);
  if (!sniffed || sniffed.kind === "executable") {
    return {
      ok: false,
      code: "INVALID_MAGIC_BYTES",
      message:
        "File header does not match a verified PNG, JPEG, GIF, WEBP, or PDF signature.",
    };
  }

  return {
    ok: true,
    attachment: {
      safeName,
      mimeType: sniffed.mimeType,
      sizeBytes: params.bytes.byteLength,
      kind: sniffed.kind,
      bytes: params.bytes,
      dataBase64: Buffer.from(params.bytes).toString("base64"),
    },
  };
}

export function validateTextAttachment(params: {
  readonly name: string;
  readonly declaredMime: string;
  readonly textContent: string;
}): ServerAttachmentValidationResult {
  const safeName = sanitizeAttachmentFilename(params.name);
  const ext = getLowerExtension(safeName);

  if (BLOCKED_SERVER_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      code: "BLOCKED_EXTENSION",
      message: "Executable and binary script files are blocked for security.",
    };
  }

  const normalizedMime = params.declaredMime.trim().toLowerCase().split(";")[0] ?? "";
  const extMeta = EXTENSION_TO_TEXT_META[ext];
  const mimeKind = ALLOWED_TEXT_MIMES[normalizedMime];

  if (!extMeta && !mimeKind) {
    return {
      ok: false,
      code: "UNSUPPORTED_TYPE",
      message:
        "Unsupported text or code file format. Allowed: TXT, MD, CSV, JSON, TS, JS, PY, SQL, YAML, TOML, HTML, CSS, XML.",
    };
  }

  const boundedText = params.textContent.slice(0, MAX_TEXT_ATTACHMENT_CHARS);
  if (boundedText.length === 0) {
    return {
      ok: false,
      code: "EMPTY_ATTACHMENT",
      message: "Attached text file cannot be empty.",
    };
  }

  if (boundedText.includes("\u0000")) {
    return {
      ok: false,
      code: "BINARY_DISGUISED_AS_TEXT",
      message: "Binary content containing NUL bytes cannot be attached as text.",
    };
  }

  const encodedBytes = new TextEncoder().encode(boundedText);
  if (encodedBytes.byteLength > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      code: "FILE_TOO_LARGE",
      message: "Text attachment exceeds the 10 MB size limit.",
    };
  }

  const sniffed = sniffBinaryMimeType(encodedBytes);
  if (sniffed?.kind === "executable") {
    return {
      ok: false,
      code: "BINARY_DISGUISED_AS_TEXT",
      message: "Executable binary content cannot be attached.",
    };
  }

  const canonicalMime = extMeta?.mimeType ?? (mimeKind ? normalizedMime : "text/plain");
  const canonicalKind = extMeta?.kind ?? mimeKind ?? "document";

  return {
    ok: true,
    attachment: {
      safeName,
      mimeType: canonicalMime,
      sizeBytes: encodedBytes.byteLength,
      kind: canonicalKind,
      bytes: encodedBytes,
      textContent: boundedText,
      textExcerpt: boundedText.slice(0, MAX_STORED_TEXT_EXCERPT_CHARS),
    },
  };
}

/**
 * Validates a serialized `POST /api/chat` attachment payload on the server.
 */
export function validateChatAttachmentInput(input: {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: AttachmentKind;
  readonly storagePath?: string;
  readonly dataBase64?: string;
  readonly textContent?: string;
}, userId: string):
  | {
      readonly ok: true;
      readonly mode: "inline";
      readonly validated: ValidatedServerAttachment;
      readonly storagePath?: string;
    }
  | {
      readonly ok: true;
      readonly mode: "stored-reference";
      readonly safeName: string;
      readonly storagePath: string;
    }
  | {
      readonly ok: false;
      readonly code: ServerAttachmentErrorCode;
      readonly message: string;
    } {
  if (input.storagePath !== undefined) {
    if (!isOwnedStoragePath(userId, input.storagePath)) {
      return {
        ok: false,
        code: "INVALID_STORAGE_PATH",
        message: "Attachment storage path does not belong to the authenticated user.",
      };
    }
  }

  if (input.dataBase64 !== undefined && input.dataBase64.length > 0) {
    const cleanBase64 = input.dataBase64.replace(/\s+/g, "");
    const decoded = new Uint8Array(Buffer.from(cleanBase64, "base64"));
    const binaryCheck = validateBinaryAttachment({
      name: input.name,
      bytes: decoded,
    });
    if (!binaryCheck.ok) return binaryCheck;
    return {
      ok: true,
      mode: "inline",
      validated: binaryCheck.attachment,
      storagePath: input.storagePath,
    };
  }

  if (input.textContent !== undefined) {
    const textCheck = validateTextAttachment({
      name: input.name,
      declaredMime: input.mimeType,
      textContent: input.textContent,
    });
    if (!textCheck.ok) return textCheck;
    return {
      ok: true,
      mode: "inline",
      validated: textCheck.attachment,
      storagePath: input.storagePath,
    };
  }

  if (input.storagePath) {
    return {
      ok: true,
      mode: "stored-reference",
      safeName: sanitizeAttachmentFilename(input.name),
      storagePath: input.storagePath,
    };
  }

  // Metadata-only historical turn without storagePath (legacy Phase 4 message)
  return {
    ok: true,
    mode: "stored-reference",
    safeName: sanitizeAttachmentFilename(input.name),
    storagePath: "",
  };
}
