import "server-only";

import type { AIProviderId } from "@/config/models";
import type { ScopedToolSet, ToolUiPayload } from "@/lib/ai/tools/types";
import type { AIToolId, GroundingCitation } from "@/types/chat";

export type AIMessageRole = "user" | "assistant";

export interface AIAttachmentPayload {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: "image" | "document" | "code";
  readonly storagePath?: string;
  /** Optional base64 payload (without `data:...;base64,` prefix) for vision/PDF inputs. */
  readonly dataBase64?: string;
  /** Optional UTF-8 text extracted from safe code/markdown/csv/txt attachments. */
  readonly textContent?: string;
}

export interface AIMessage {
  readonly role: AIMessageRole;
  readonly content: string;
  readonly attachments?: readonly AIAttachmentPayload[];
}

export interface AIUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
}

export type AIErrorCode =
  | "PROVIDER_NOT_CONFIGURED"
  | "UNKNOWN_MODEL"
  | "MODERATION_BLOCKED"
  | "SAFETY_BLOCKED"
  | "RATE_LIMITED"
  | "INVALID_PROVIDER_URL"
  | "UPSTREAM_ERROR"
  | "EDIT_INCOMPLETE"
  | "ABORTED";

export type StreamEvent =
  | {
      readonly type: "delta";
      readonly text: string;
    }
  | {
      readonly type: "tool_call";
      readonly callId: string;
      readonly toolName: string;
      readonly args: Readonly<Record<string, unknown>>;
    }
  | {
      readonly type: "tool_result";
      readonly callId: string;
      readonly toolName: string;
      readonly ok: boolean;
      readonly summary: string;
      readonly durationMs: number;
      /** UI-only structured payload (never the raw model-facing output). */
      readonly data?: ToolUiPayload;
      /** Stable machine-readable failure code for UI handling. */
      readonly errorCode?: string;
    }
  | {
      readonly type: "citations";
      readonly citations: readonly GroundingCitation[];
      readonly searchQueries?: readonly string[];
    }
  | {
      readonly type: "done";
      readonly finishReason?: string;
      readonly usage?: AIUsage;
    }
  | {
      readonly type: "error";
      readonly code: AIErrorCode;
      readonly message: string;
    };

export interface GenerateStreamOptions {
  readonly model: string;
  readonly messages: readonly AIMessage[];
  readonly systemInstruction?: string;
  readonly trustedSystemInstruction?: string;
  readonly enabledTools?: readonly AIToolId[];
  readonly locale?: "en" | "ar";
  readonly signal?: AbortSignal;
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
  /**
   * Optional internal hook invoked immediately before the first upstream network request
   * (after local configuration and URL validation succeed). If it throws, the provider
   * propagates the error without making an upstream network request.
   */
  readonly beforeUpstreamRequest?: () => Promise<void> | void;
  /**
   * Optional request-scoped function tools (e.g. an attached GitHub connector).
   * Only honored by providers with `supportsScopedTools === true`.
   */
  readonly scopedTools?: ScopedToolSet;
}

export interface AIProvider {
  readonly id: AIProviderId;
  /**
   * Indicates whether this provider guarantees invoking `options.beforeUpstreamRequest`
   * immediately before initiating its first upstream network call.
   */
  readonly supportsBeforeUpstreamRequestHook?: boolean;
  /** Indicates whether this provider executes `options.scopedTools` function calls. */
  readonly supportsScopedTools?: boolean;
  isConfigured(modelId?: string): boolean;
  getMissingEnvKeys(modelId?: string): readonly string[];
  generateStream(options: GenerateStreamOptions): AsyncIterable<StreamEvent>;
}

export class AIProviderError extends Error {
  readonly code: AIErrorCode;
  readonly statusCode: number;

  constructor(code: AIErrorCode, message: string, statusCode = 502) {
    super(message);
    this.name = "AIProviderError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

const BASE_NEXA_SYSTEM_PROMPT = [
  'You are ChatPhoton AI ("Your Intelligence. One Interface.", official website: chatphoton.ai), a precise, helpful, security-conscious multimodal AI assistant.',
  "Respond in the same language the user writes in (including fluent English and Modern Standard Arabic) unless explicitly asked to translate or switch languages.",
  "Format technical answers cleanly using Markdown and fenced code blocks with accurate language tags. Never output raw unsanitized HTML scripts or fabricate API details.",
].join(" ");

const TOOL_GUIDANCE_PROMPT =
  "When tools are available, invoke `evaluate_math` for exact calculations instead of estimating, `get_current_datetime` for live time/timezone queries, `read_public_url` when asked to inspect a public https:// URL, and `inspect_structured_data` for exact character/byte/hash or JSON validation.";

/**
 * Combines ChatPhoton AI's foundational system prompt with optional tool guidance,
 * an optional trusted system-level instruction, and an optional user-configured custom
 * system instruction without allowing overrides to erase core safety boundaries.
 */
export function buildNexaSystemInstruction(
  customInstruction?: string,
  hasActiveTools = false,
  trustedSystemInstruction?: string,
): string {
  const sections = [BASE_NEXA_SYSTEM_PROMPT];
  if (hasActiveTools) {
    sections.push(TOOL_GUIDANCE_PROMPT);
  }
  const trimmedTrusted = trustedSystemInstruction?.trim();
  if (trimmedTrusted) {
    sections.push(`Trusted system instruction:\n${trimmedTrusted}`);
  }
  const trimmedCustom = customInstruction?.trim();
  if (trimmedCustom) {
    sections.push(`User workspace preference:\n${trimmedCustom}`);
  }
  return sections.join("\n\n");
}
