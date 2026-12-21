import "server-only";

import {
  GoogleGenAI,
  type Content,
  type FunctionCall,
  type GenerateContentResponse,
  type GroundingMetadata,
  type Part,
  type Tool,
} from "@google/genai";

import { resolveToolIdFromFunctionName } from "@/config/tools";
import {
  executeRegisteredToolCall,
  executeScopedToolCall,
  resolveToolSet,
} from "@/lib/ai/tools/registry";
import type { ScopedFunctionTool } from "@/lib/ai/tools/types";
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
import type { GroundingCitation } from "@/types/chat";

const BLOCKED_FINISH_REASONS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "IMAGE_SAFETY",
]);

const MAX_TOOL_ROUNDS = 4;

/** Finish reasons meaning a tool call was generated but could not be used. */
const BROKEN_TOOL_CALL_REASONS = new Set([
  "MALFORMED_FUNCTION_CALL",
  "UNEXPECTED_TOOL_CALL",
]);

const EDIT_INCOMPLETE_MESSAGE = {
  en: "The edit could not be completed because the generated response was incomplete. No incomplete change was saved and your repository was not modified. Try a smaller change or fewer files.",
  ar: "تعذّر إكمال التعديل لأن الرد المُولَّد كان غير مكتمل. لم يُحفظ أي تعديل ناقص ولم يتغير المستودع. جرّب تعديلاً أصغر أو ملفات أقل.",
} as const;

class BeforeUpstreamRequestError extends Error {
  readonly originalError: unknown;

  constructor(originalError: unknown) {
    super("beforeUpstreamRequest hook failed");
    this.name = "BeforeUpstreamRequestError";
    this.originalError = originalError;
  }
}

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
  const candidateParts = chunk.candidates?.[0]?.content?.parts;
  if (Array.isArray(candidateParts) && candidateParts.length > 0) {
    let combined = "";
    for (const part of candidateParts) {
      if (
        part &&
        !part.thought &&
        !part.functionCall &&
        typeof part.text === "string"
      ) {
        combined += part.text;
      }
    }
    return combined;
  }

  try {
    if (typeof chunk.text === "string") {
      return chunk.text;
    }
  } catch {
    // Fallback if SDK getter throws on functionCall-only chunks.
  }

  return "";
}

function extractSafeGrounding(
  metadata: GroundingMetadata | undefined,
): {
  readonly citations: GroundingCitation[];
  readonly queries: string[];
} {
  if (!metadata) return { citations: [], queries: [] };

  const citations: GroundingCitation[] = [];
  for (const chunk of metadata.groundingChunks ?? []) {
    const rawUri = chunk.web?.uri?.trim();
    if (!rawUri) continue;
    try {
      const parsed = new URL(rawUri);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      const domain = chunk.web?.domain?.trim() || parsed.hostname;
      const title = chunk.web?.title?.trim() || domain;
      citations.push({ title, url: parsed.toString(), domain });
    } catch {
      continue;
    }
  }

  const queries = (metadata.webSearchQueries ?? [])
    .map((q) => q.trim())
    .filter((q) => q.length > 0);

  return { citations, queries };
}

function isUnsupportedMultiToolCombinationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as Record<string, unknown>;
  const msg = typeof rec.message === "string" ? rec.message.toLowerCase() : "";
  return (
    msg.includes("tool use with function calling is unsupported") ||
    msg.includes("multiple tools are supported only") ||
    (msg.includes("google_search") && msg.includes("function_declarations"))
  );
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
        tools?: Tool[];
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
  readonly supportsBeforeUpstreamRequestHook = true as const;
  readonly supportsScopedTools = true as const;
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

    const toolSet = resolveToolSet(options.enabledTools);
    const hasBuiltInFunctionTools = toolSet.functionDeclarations.length > 0;
    // Request-scoped tools (e.g. attached connector) never shadow registry tools.
    const scopedToolsByName = new Map<string, ScopedFunctionTool>();
    for (const scopedTool of options.scopedTools?.tools ?? []) {
      if (!toolSet.functionToolsByName.has(scopedTool.functionName)) {
        scopedToolsByName.set(scopedTool.functionName, scopedTool);
      }
    }
    const allFunctionDeclarations = [
      ...toolSet.functionDeclarations,
      ...Array.from(scopedToolsByName.values(), (tool) => tool.declaration),
    ];
    const hasFunctionTools = allFunctionDeclarations.length > 0;
    const hasAnyTools = toolSet.useGoogleSearch || hasFunctionTools;
    const maxToolRounds =
      scopedToolsByName.size > 0
        ? Math.max(MAX_TOOL_ROUNDS, (options.scopedTools?.maxToolSteps ?? 0) + 1)
        : MAX_TOOL_ROUNDS;

    const buildToolsArray = (allowMixed: boolean): Tool[] | undefined => {
      if (toolSet.useGoogleSearch && hasFunctionTools) {
        if (allowMixed) {
          return [
            { googleSearch: {} },
            { functionDeclarations: allFunctionDeclarations },
          ];
        }
        return [{ googleSearch: {} }];
      }
      if (toolSet.useGoogleSearch) {
        return [{ googleSearch: {} }];
      }
      if (hasFunctionTools) {
        return [{ functionDeclarations: allFunctionDeclarations }];
      }
      return undefined;
    };

    const workingContents: Content[] = mapMessagesToGeminiContents(
      options.messages,
    );
    const citationByUrl = new Map<string, GroundingCitation>();
    const searchQuerySet = new Set<string>();
    let emittedWebSearchTrace = false;

    let finishReason: string | undefined;
    let latestUsage: AIUsage | undefined;
    let allowMixedTools = true;
    let upstreamAuthorized = false;

    try {
      for (let round = 0; round < maxToolRounds; round += 1) {
        if (options.signal?.aborted) return;

        const activeTools = buildToolsArray(allowMixedTools);
        const maxOutputTokens =
          options.maxOutputTokens !== undefined
            ? (options.scopedTools?.resolveMaxOutputTokens?.(options.maxOutputTokens) ??
              options.maxOutputTokens)
            : undefined;
        const requestConfig = {
          systemInstruction: buildNexaSystemInstruction(
            options.systemInstruction,
            hasAnyTools && hasBuiltInFunctionTools,
            options.trustedSystemInstruction,
          ),
          abortSignal: options.signal,
          ...(options.temperature !== undefined
            ? { temperature: options.temperature }
            : {}),
          ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
          ...(activeTools ? { tools: activeTools } : {}),
        };

        if (!upstreamAuthorized) {
          upstreamAuthorized = true;
          if (options.beforeUpstreamRequest) {
            try {
              await options.beforeUpstreamRequest();
            } catch (hookErr) {
              throw new BeforeUpstreamRequestError(hookErr);
            }
          }
        }

        if (options.signal?.aborted) return;

        let responseStream: AsyncIterable<GenerateContentResponse>;
        try {
          responseStream = await client.models.generateContentStream({
            model: options.model,
            contents: workingContents,
            config: requestConfig,
          });
        } catch (openErr) {
          if (
            allowMixedTools &&
            toolSet.useGoogleSearch &&
            hasFunctionTools &&
            isUnsupportedMultiToolCombinationError(openErr)
          ) {
            allowMixedTools = false;
            const fallbackTools = buildToolsArray(false);
            responseStream = await client.models.generateContentStream({
              model: options.model,
              contents: workingContents,
              config: {
                ...requestConfig,
                ...(fallbackTools ? { tools: fallbackTools } : {}),
              },
            });
          } else {
            throw openErr;
          }
        }

        const roundModelParts: Part[] = [];
        const roundFunctionCalls: FunctionCall[] = [];
        // Tracked per round: an earlier round's STOP must not vouch for this one.
        let roundFinishReason: string | undefined;
        let roundTextChars = 0;
        if (options.scopedTools) finishReason = undefined;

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

          const firstCandidate = chunk.candidates?.[0];
          const candidateReason = firstCandidate?.finishReason;
          if (candidateReason) {
            finishReason = String(candidateReason);
            roundFinishReason = finishReason;
          }

          if (chunk.usageMetadata) {
            latestUsage = {
              inputTokens: chunk.usageMetadata.promptTokenCount,
              outputTokens: chunk.usageMetadata.candidatesTokenCount,
              totalTokens: chunk.usageMetadata.totalTokenCount,
            };
          }

          if (firstCandidate?.groundingMetadata) {
            const { citations, queries } = extractSafeGrounding(
              firstCandidate.groundingMetadata,
            );
            for (const cit of citations) {
              citationByUrl.set(cit.url, cit);
            }
            for (const q of queries) {
              searchQuerySet.add(q);
            }
            if (
              !emittedWebSearchTrace &&
              (queries.length > 0 || citations.length > 0)
            ) {
              emittedWebSearchTrace = true;
              const searchCallId = `grounding_${round}`;
              yield {
                type: "tool_call",
                callId: searchCallId,
                toolName: "web_search",
                args: queries.length > 0 ? { queries } : {},
              };
              yield {
                type: "tool_result",
                callId: searchCallId,
                toolName: "web_search",
                ok: true,
                summary:
                  citations.length > 0
                    ? `${citations.length} grounded web ${citations.length === 1 ? "source" : "sources"}`
                    : queries.join(", "),
                durationMs: 0,
              };
            }
          }

          const candidateParts = firstCandidate?.content?.parts;
          if (Array.isArray(candidateParts)) {
            for (const part of candidateParts) {
              roundModelParts.push(part);
              if (part.functionCall?.name) {
                roundFunctionCalls.push(part.functionCall);
              }
            }
          } else if (Array.isArray(chunk.functionCalls)) {
            for (const fnCall of chunk.functionCalls) {
              if (fnCall.name) {
                roundFunctionCalls.push(fnCall);
                roundModelParts.push({ functionCall: fnCall });
              }
            }
          }

          const deltaText = extractChunkText(chunk);
          if (deltaText.length > 0) {
            roundTextChars += deltaText.length;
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

        // Edit proposals carry whole files, so cut-off output must never reach the tool.
        const editTools = Array.from(scopedToolsByName.values()).filter(
          (tool) => tool.requiresCompleteGeneration,
        );
        if (editTools.length > 0) {
          const hasEditCall = roundFunctionCalls.some((call) =>
            editTools.some((tool) => tool.functionName === call.name),
          );
          // MAX_TOKENS with far less text than the budget: the rest was an unfinished call.
          const lostCall =
            roundFunctionCalls.length === 0 &&
            roundFinishReason === "MAX_TOKENS" &&
            roundTextChars < (maxOutputTokens ?? 0);
          const editIncomplete =
            BROKEN_TOOL_CALL_REASONS.has(roundFinishReason ?? "") ||
            lostCall ||
            (hasEditCall &&
              (roundFinishReason !== "STOP" || round >= maxToolRounds - 1));
          if (editIncomplete) {
            yield {
              type: "error",
              code: "EDIT_INCOMPLETE",
              message: EDIT_INCOMPLETE_MESSAGE[options.locale ?? "en"],
            };
            return;
          }
        }

        if (
          roundFunctionCalls.length === 0 ||
          round >= maxToolRounds - 1 ||
          !hasFunctionTools
        ) {
          break;
        }

        // Preserve exact model parts (including `thoughtSignature`) for the tool turn.
        workingContents.push({
          role: "model",
          parts: roundModelParts,
        });

        const responseParts: Part[] = [];
        for (let idx = 0; idx < roundFunctionCalls.length; idx += 1) {
          if (options.signal?.aborted) return;

          const fnCall = roundFunctionCalls[idx]!;
          const rawFunctionName = fnCall.name ?? "unknown_tool";
          const uiToolName =
            resolveToolIdFromFunctionName(rawFunctionName) ?? rawFunctionName;
          const callId = fnCall.id || `call_${round}_${idx}`;
          const safeArgs =
            fnCall.args && typeof fnCall.args === "object" ? fnCall.args : {};
          const scopedTool = scopedToolsByName.get(rawFunctionName);

          yield {
            type: "tool_call",
            callId,
            toolName: uiToolName,
            args: scopedTool?.displayArgs
              ? scopedTool.displayArgs(safeArgs)
              : safeArgs,
          };

          const toolContext = {
            signal: options.signal,
            locale: options.locale,
          };
          const execResult = scopedTool
            ? await executeScopedToolCall(scopedTool, safeArgs, toolContext)
            : await executeRegisteredToolCall({
                toolSet,
                functionName: rawFunctionName,
                rawArgs: safeArgs,
                context: toolContext,
              });

          if (execResult.citation) {
            citationByUrl.set(execResult.citation.url, execResult.citation);
          }

          // Only UI-safe fields reach the client; `output` stays model-facing.
          yield {
            type: "tool_result",
            callId,
            toolName: uiToolName,
            ok: execResult.ok,
            summary: execResult.summary,
            durationMs: execResult.durationMs,
            ...(execResult.uiPayload ? { data: execResult.uiPayload } : {}),
            ...(execResult.errorCode ? { errorCode: execResult.errorCode } : {}),
          };

          responseParts.push({
            functionResponse: {
              ...(fnCall.id ? { id: fnCall.id } : {}),
              name: rawFunctionName,
              response: execResult.output,
            },
          });
        }

        workingContents.push({
          role: "user",
          parts: responseParts,
        });
      }

      if (citationByUrl.size > 0 || searchQuerySet.size > 0) {
        yield {
          type: "citations",
          citations: Array.from(citationByUrl.values()),
          ...(searchQuerySet.size > 0
            ? { searchQueries: Array.from(searchQuerySet) }
            : {}),
        };
      }

      yield {
        type: "done",
        // Gemini always sends a finishReason on the final candidate; its absence means the stream was cut off.
        finishReason: finishReason ?? "INCOMPLETE",
        usage: latestUsage,
      };
    } catch (err) {
      if (err instanceof BeforeUpstreamRequestError) {
        throw err.originalError;
      }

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
