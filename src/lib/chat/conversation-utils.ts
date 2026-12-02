import type {
  AttachmentKind,
  Conversation,
  ConversationGroup,
} from "@/types/chat";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB per file
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
export const MAX_IMAGE_ATTACHMENTS_PER_MESSAGE = 2;

const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const DOCUMENT_MIME_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
]);

const CODE_MIME_TYPES = new Set([
  "application/json",
  "text/javascript",
  "application/javascript",
  "text/typescript",
  "text/html",
  "text/css",
  "text/xml",
  "application/xml",
]);

const SAFE_TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".sql",
  ".yaml",
  ".yml",
  ".toml",
  ".html",
  ".css",
]);

/** Explicitly blocked executable / archive extensions (defense in depth). */
const BLOCKED_EXTENSIONS = new Set([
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
]);

export type AttachmentValidationErrorCode =
  | "blocked-type"
  | "unsupported-type"
  | "file-too-large"
  | "empty-file";

export type AttachmentValidationResult =
  | { readonly ok: true; readonly kind: AttachmentKind }
  | { readonly ok: false; readonly code: AttachmentValidationErrorCode };

function getExtension(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === filename.length - 1) return "";
  return filename.slice(lastDot).toLowerCase();
}

/**
 * Strictly validates client-selected files before previewing or queuing.
 * Uploaded files are NEVER executed (AGENTS.md Rule 3).
 */
export function validateAttachmentFile(
  file: Pick<File, "name" | "type" | "size">,
): AttachmentValidationResult {
  const ext = getExtension(file.name);
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return { ok: false, code: "blocked-type" };
  }
  if (file.size <= 0) {
    return { ok: false, code: "empty-file" };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, code: "file-too-large" };
  }

  const mime = file.type.toLowerCase();
  if (IMAGE_MIME_TYPES.has(mime)) {
    return { ok: true, kind: "image" };
  }
  if (DOCUMENT_MIME_TYPES.has(mime)) {
    return { ok: true, kind: "document" };
  }
  if (CODE_MIME_TYPES.has(mime)) {
    return { ok: true, kind: "code" };
  }
  if (SAFE_TEXT_EXTENSIONS.has(ext)) {
    return {
      ok: true,
      kind: ext === ".txt" || ext === ".md" || ext === ".csv" ? "document" : "code",
    };
  }

  return { ok: false, code: "unsupported-type" };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function deriveConversationTitle(
  rawPrompt: string,
  fallbackTitle: string,
): string {
  const cleaned = rawPrompt
    .replace(/[#>*_`~[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallbackTitle;
  if (cleaned.length <= 48) return cleaned;
  return `${cleaned.slice(0, 47).trimEnd()}…`;
}

function startOfLocalDay(date: Date): number {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

export function groupConversations(
  conversations: readonly Conversation[],
  searchQuery: string,
  now?: Date,
): ConversationGroup[] {
  if (conversations.length === 0) return [];

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filtered = normalizedQuery
    ? conversations.filter((conv) => {
        if (conv.title.toLowerCase().includes(normalizedQuery)) return true;
        return conv.messages.some((msg) =>
          msg.content.toLowerCase().includes(normalizedQuery),
        );
      })
    : conversations;

  if (filtered.length === 0) return [];

  const sorted = [...filtered].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );

  const referenceNow = now ?? new Date();
  const todayStart = startOfLocalDay(referenceNow);
  const sevenDaysAgoStart = todayStart - 7 * 24 * 60 * 60 * 1000;

  const pinned: Conversation[] = [];
  const today: Conversation[] = [];
  const previous7Days: Conversation[] = [];
  const older: Conversation[] = [];

  for (const conv of sorted) {
    if (conv.pinned) {
      pinned.push(conv);
      continue;
    }
    const updatedMs = new Date(conv.updatedAt).getTime();
    if (updatedMs >= todayStart) {
      today.push(conv);
    } else if (updatedMs >= sevenDaysAgoStart) {
      previous7Days.push(conv);
    } else {
      older.push(conv);
    }
  }

  const groups: ConversationGroup[] = [];
  if (pinned.length > 0) groups.push({ key: "pinned", items: pinned });
  if (today.length > 0) groups.push({ key: "today", items: today });
  if (previous7Days.length > 0) {
    groups.push({ key: "previous7Days", items: previous7Days });
  }
  if (older.length > 0) groups.push({ key: "older", items: older });
  return groups;
}
