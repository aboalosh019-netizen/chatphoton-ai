import "server-only";

import type { AIProviderId } from "@/config/models";

export type AIMessageRole = "user" | "assistant";

export interface AIAttachmentPayload {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: "image" | "document" | "code";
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
  | "ABORTED";

export type StreamEvent =
  | {
      readonly type: "delta";
      readonly text: string;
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
  readonly signal?: AbortSignal;
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
}

export interface AIProvider {
  readonly id: AIProviderId;
  isConfigured(): boolean;
  getMissingEnvKeys(): readonly string[];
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
  "You are ChatPhoton AI (\"Your Intelligence. One Interface.\", official website: chatphoton.ai), a precise, helpful, security-conscious multimodal AI assistant.",
  "Respond in the same language the user writes in (including fluent English and Modern Standard Arabic) unless explicitly asked to translate or switch languages.",
  "Format technical answers cleanly using Markdown and fenced code blocks with accurate language tags. Never output raw unsanitized HTML scripts or fabricate API details.",
].join(" ");

/**
 * Combines ChatPhoton AI's foundational system prompt with an optional user-configured
 * custom system instruction without allowing user overrides to erase core safety boundaries.
 */
export function buildNexaSystemInstruction(customInstruction?: string): string {
  const trimmed = customInstruction?.trim();
  if (!trimmed) {
    return BASE_NEXA_SYSTEM_PROMPT;
  }
  return `${BASE_NEXA_SYSTEM_PROMPT}\n\nUser workspace preference:\n${trimmed}`;
}
