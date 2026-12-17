import type { VerifiedModelId } from "@/config/models";

export type AttachmentKind = "image" | "document" | "code";

export interface AssistantMessageVersion {
  readonly id: string;
  readonly content: string;
  readonly modelId: VerifiedModelId;
  readonly createdAt: string;
  readonly status: MessageStatus;
  readonly errorMessage?: string;
  readonly toolInvocations?: readonly ToolInvocation[];
  readonly citations?: readonly GroundingCitation[];
  readonly searchQueries?: readonly string[];
}

export type AIToolId =
  | "web_search"
  | "url_reader"
  | "calculator"
  | "datetime"
  | "structured_analyzer";

export interface ComposerAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: AttachmentKind;
  /** Object URL generated strictly for local image thumbnail preview; revoked on cleanup. */
  readonly previewUrl?: string;
  /** Optional text excerpt cached locally for instant code/document preview. */
  readonly textExcerpt?: string;
  /** Optional pre-uploaded Supabase Storage object path (`<userId>/...`). */
  readonly storagePath?: string;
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
  readonly downloadUrl?: string;
  readonly storagePath?: string;
  readonly textExcerpt?: string;
}

export type ToolInvocationStatus = "running" | "success" | "error";

export interface ToolInvocation {
  readonly callId: string;
  readonly toolName: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly status: ToolInvocationStatus;
  readonly summary?: string;
  readonly durationMs?: number;
  /** UI-only structured payload (e.g. connector proposal card). */
  readonly data?: Readonly<Record<string, unknown>>;
  /** Stable machine-readable failure code. */
  readonly errorCode?: string;
}

export interface GroundingCitation {
  readonly title: string;
  readonly url: string;
  readonly domain?: string;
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
  readonly toolInvocations?: readonly ToolInvocation[];
  readonly citations?: readonly GroundingCitation[];
  readonly searchQueries?: readonly string[];
  readonly status: MessageStatus;
  readonly errorMessage?: string;
  readonly versions?: readonly AssistantMessageVersion[];
  readonly activeVersionIndex?: number;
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

export type BannerActionKind =
  | "retry-load"
  | "regenerate"
  | "sign-in"
  | "upgrade-pricing"
  | "connect-github";

export interface BannerUpgradePromptMeta {
  readonly kind: "pro_required" | "quota_exceeded";
  readonly resetAt?: string;
}

export interface WorkspaceBanner {
  readonly id: string;
  readonly tone: BannerTone;
  readonly title: string;
  readonly description: string;
  readonly actionLabel?: string;
  readonly actionKind?: BannerActionKind;
  readonly upgradeMeta?: BannerUpgradePromptMeta;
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
