import "server-only";

import {
  GoogleGenAI,
  type Content,
  type GenerateContentResponse,
  type Part,
} from "@google/genai";

import {
  buildNexaSystemInstruction,
  type AIMessage,
  type AIProvider,
  type AIUsage,
  type GenerateStreamOptions,
  type StreamEvent,
} from "@/lib/ai/types";
import {
  getMissingEnvKeys,
  getServerEnv,
  isConfigured,
} from "@/lib/security/env";

const BLOCKED_FINISH_REASONS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "IMAGE_SAFETY",
]);

function mapMessagesToGeminiContents(messages: readonly AIMessage[]): Content[] {
  return messages.map((msg) => {
    const parts: Part[] = [];

    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        if (att.dataBase64) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64,
            },
          });
        } else if (att.textContent) {
          parts.push({
            text: `--- Attached file: ${att.name} (${att.mimeType}) ---\n${att.textContent}`,
          });
        }
      }
    }

    if (msg.content.trim().length > 0 || parts.length === 0) {
      parts.push({ text: msg.content || " " });
    }

    return {
      role: msg.role === "assistant" ? "model" : "user",
      parts,
    };
  });
}

function extractChunkText(chunk: GenerateContentResponse): string {
  try {
    if (typeof chunk.text === "string") {
      return chunk.text;
    }
  } catch {
    // Fallback to manual part inspection if SDK getter throws on non-text chunks.
  }

  const candidateParts = chunk.candidates?.[0]?.content?.parts;
  if (!Array.isArray(candidateParts)) return "";

  let combined = "";
  for (const part of candidateParts) {
    if (part && !part.thought && typeof part.text === "string") {
      combined += part.text;
    }
  }
  return combined;
}

function classifyGeminiError(err: unknown): {
  readonly code: "RATE_LIMITED" | "UPSTREAM_ERROR";
  readonly message: string;
} {
  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    const status =
      typeof record.status === "number"
        ? record.status
        : typeof record.code === "number"
          ? record.code
          : undefined;
    const rawMsg =
      typeof record.message === "string" ? record.message.toLowerCase() : "";

    if (
      status === 429 ||
      rawMsg.includes("429") ||
      rawMsg.includes("resource_exhausted") ||
      rawMsg.includes("quota")
    ) {
      return {
        code: "RATE_LIMITED",
        message:
          "Google Gemini API rate limit or quota reached. Please wait a moment and try again.",
      };
    }
  }

  return {
    code: "UPSTREAM_ERROR",
    message:
      "Google Gemini could not complete this request right now. Please try again.",
  };
}

export interface GeminiStreamClient {
  readonly models: {
    generateContentStream: (params: {
      model: string;
      contents: Content[];
      config?: {
        systemInstruction?: string;
        abortSignal?: AbortSignal;
        temperature?: number;
        maxOutputTokens?: number;
      };
    }) => Promise<AsyncIterable<GenerateContentResponse>>;
  };
}

export interface GeminiProviderConfig {
  readonly apiKey?: string;
  readonly clientFactory?: (apiKey: string) => GeminiStreamClient;
}

export class GeminiProvider implements AIProvider {
  readonly id = "gemini" as const;
  private readonly customConfig?: GeminiProviderConfig;

  constructor(config?: GeminiProviderConfig) {
    this.customConfig = config;
  }

  isConfigured(): boolean {
    if (this.customConfig?.apiKey) {
      return this.customConfig.apiKey.trim().length > 0;
    }
    return isConfigured.gemini();
  }

  getMissingEnvKeys(): readonly string[] {
    if (this.customConfig?.apiKey && this.customConfig.apiKey.trim().length > 0) {
      return [];
    }
    return getMissingEnvKeys("gemini");
  }

  async *generateStream(
    options: GenerateStreamOptions,
  ): AsyncGenerator<StreamEvent, void, unknown> {
    const apiKey =
      this.customConfig?.apiKey?.trim() || getServerEnv().GEMINI_API_KEY;

    if (!apiKey) {
      yield {
        type: "error",
        code: "PROVIDER_NOT_CONFIGURED",
        message:
          "Google Gemini API key is not configured on the server (missing GEMINI_API_KEY).",
      };
      return;
    }

    const client: GeminiStreamClient = this.customConfig?.clientFactory
      ? this.customConfig.clientFactory(apiKey)
      : new GoogleGenAI({ apiKey });

    let finishReason: string | undefined;
    let latestUsage: AIUsage | undefined;

    try {
      const responseStream = await client.models.generateContentStream({
        model: options.model,
        contents: mapMessagesToGeminiContents(options.messages),
        config: {
          systemInstruction: buildNexaSystemInstruction(
            options.systemInstruction,
          ),
          abortSignal: options.signal,
          ...(options.temperature !== undefined
            ? { temperature: options.temperature }
            : {}),
          ...(options.maxOutputTokens !== undefined
            ? { maxOutputTokens: options.maxOutputTokens }
            : {}),
        },
      });

      for await (const chunk of responseStream) {
        if (options.signal?.aborted) {
          return;
        }

        if (chunk.promptFeedback?.blockReason) {
          yield {
            type: "error",
            code: "SAFETY_BLOCKED",
            message:
              "This request was blocked by safety filters. Please adjust your prompt and try again.",
          };
          return;
        }

        const candidateReason = chunk.candidates?.[0]?.finishReason;
        if (candidateReason) {
          finishReason = String(candidateReason);
        }

        if (chunk.usageMetadata) {
          latestUsage = {
            inputTokens: chunk.usageMetadata.promptTokenCount,
            outputTokens: chunk.usageMetadata.candidatesTokenCount,
            totalTokens: chunk.usageMetadata.totalTokenCount,
          };
        }

        const deltaText = extractChunkText(chunk);
        if (deltaText.length > 0) {
          yield { type: "delta", text: deltaText };
        }

        if (finishReason && BLOCKED_FINISH_REASONS.has(finishReason)) {
          yield {
            type: "error",
            code: "SAFETY_BLOCKED",
            message:
              "Generation stopped due to safety policies. Please try rephrasing your prompt.",
          };
          return;
        }
      }

      yield {
        type: "done",
        finishReason: finishReason ?? "STOP",
        usage: latestUsage,
      };
    } catch (err) {
      if (
        options.signal?.aborted ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }

      const classified = classifyGeminiError(err);
      yield {
        type: "error",
        code: classified.code,
        message: classified.message,
      };
    }
  }
}
