import "server-only";

import type { FunctionDeclaration } from "@google/genai";
import type { z } from "zod";

import type { AIToolId, GroundingCitation } from "@/types/chat";

export interface ToolExecutionContext {
  readonly signal?: AbortSignal;
  readonly locale?: "en" | "ar";
}

export interface ToolExecutionResult {
  readonly ok: boolean;
  /** Structured JSON payload returned to the model via `FunctionResponse.response`. */
  readonly output: Record<string, unknown>;
  /** Concise human-readable status summary streamed to the UI tool trace. */
  readonly summary: string;
  /** Optional verified external web citation surfaced in the assistant response. */
  readonly citation?: GroundingCitation;
}

export interface ServerFunctionTool<TArgs = unknown> {
  readonly id: AIToolId;
  readonly functionName: string;
  readonly declaration: FunctionDeclaration;
  readonly argsSchema: z.ZodType<TArgs>;
  execute(args: TArgs, context: ToolExecutionContext): Promise<ToolExecutionResult>;
}
