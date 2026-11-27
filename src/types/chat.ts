import type { VerifiedModelId } from "@/config/models";

export type AttachmentKind = "image" | "document" | "code";

export interface ComposerAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: AttachmentKind;
  /** Object URL generated strictly for local image thumbnail preview; revoked on cleanup. */
  readonly previewUrl?: string;
  /** Validated browser File handle encoded server-bound when sending a message. */
  readonly file?: File;
}

export interface MessageAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: AttachmentKind;
  readonly previewUrl?: string;
}

export type MessageRole = "user" | "assistant";

export type MessageStatus =
  | "complete"
  | "streaming"
  | "queued-local"
  | "error";

export interface ChatMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly role: MessageRole;
  readonly content: string;
  readonly createdAt: string;
  readonly modelId?: VerifiedModelId;
  readonly attachments?: readonly MessageAttachment[];
  readonly status: MessageStatus;
  readonly errorMessage?: string;
}

export interface Conversation {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly pinned: boolean;
  readonly modelId: VerifiedModelId;
  readonly messages: readonly ChatMessage[];
}

export type ConversationGroupKey =
  | "pinned"
  | "today"
  | "previous7Days"
  | "older";

export interface ConversationGroup {
  readonly key: ConversationGroupKey;
  readonly items: readonly Conversation[];
}

export type BannerTone = "info" | "warning" | "error";

export type BannerActionKind = "retry-load" | "regenerate" | "sign-in";

export interface WorkspaceBanner {
  readonly id: string;
  readonly tone: BannerTone;
  readonly title: string;
  readonly description: string;
  readonly actionLabel?: string;
  readonly actionKind?: BannerActionKind;
}

export interface UserProfileSummary {
  readonly displayName: string;
  readonly email: string | null;
  readonly avatarUrl?: string | null;
  readonly isAuthenticated: boolean;
}

export interface WorkspacePreferences {
  readonly defaultModelId: VerifiedModelId;
  readonly centeredWelcomeComposer: boolean;
  readonly enterToSend: boolean;
  readonly systemInstruction: string;
}
