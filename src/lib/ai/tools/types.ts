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

/**
 * Request-scoped function tool injected for a single chat turn (e.g. tools
 * bound to an attached connector repository). Unlike registry tools, these are
 * created per request with their own bound context and never become globally
 * available. `execute` must validate `rawArgs` itself and never throw.
 */
export interface ScopedFunctionTool {
  readonly functionName: string;
  readonly declaration: FunctionDeclaration;
  execute(
    rawArgs: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<ToolExecutionResult>;
  /** Optional sanitized/compact args for UI traces & persisted metadata. */
  displayArgs?(rawArgs: Record<string, unknown>): Record<string, unknown>;
}

export interface ScopedToolSet {
  readonly tools: readonly ScopedFunctionTool[];
  /** Upper bound on scoped tool executions per turn (enforced by the tools themselves). */
  readonly maxToolSteps: number;
}
