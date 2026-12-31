import "server-only";

import type { FunctionDeclaration } from "@google/genai";
import type { z } from "zod";

import type { Json } from "@/lib/supabase/database.types";
import type { AIToolId, GroundingCitation } from "@/types/chat";

/** One file row of a connector proposal card (no file contents, no diff). */
export type ConnectorProposalUiFile = {
  path: string;
  action: "create" | "update" | "delete";
  additions: number;
  deletions: number;
  sensitive: boolean;
};

/** UI-only payload describing a freshly drafted connector edit proposal. */
export type ConnectorProposalUiPayload = {
  kind: "connector_proposal";
  proposalId: string;
  /** Always set by the server; optional only for payloads persisted before Stage 3. */
  owner?: string;
  repo?: string;
  title: string;
  baseBranch: string;
  targetBranch: string;
  files: ConnectorProposalUiFile[];
};

/**
 * JSON-safe UI payload forwarded to SSE `tool_result.data` and persisted
 * metadata (type aliases keep implicit index signatures, so it is `Json`).
 */
export type ToolUiPayload = ConnectorProposalUiPayload;

/** Compile-time guard: every UI payload must be assignable to a JSON object. */
export type ToolUiPayloadIsJson = ToolUiPayload extends Record<string, Json> ? true : never;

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
  /**
   * Optional UI-only structured payload. Streamed to the client as
   * `tool_result.data` and persisted in `toolInvocations`; NEVER sent to the model.
   */
  readonly uiPayload?: ToolUiPayload;
  /** Optional stable failure code surfaced to the UI as `tool_result.errorCode`. */
  readonly errorCode?: string;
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
  /**
   * Set for tools whose arguments carry whole documents: the provider must run
   * them only after a cleanly finished generation, never on cut-off output.
   */
  readonly requiresCompleteGeneration?: boolean;
  /** Optional sanitized/compact args for UI traces & persisted metadata. */
  displayArgs?(rawArgs: Record<string, unknown>): Record<string, unknown>;
}

export interface ScopedToolSet {
  readonly tools: readonly ScopedFunctionTool[];
  /** Upper bound on scoped tool executions per turn (enforced by the tools themselves). */
  readonly maxToolSteps: number;
  /**
   * Optional server-side output budget for the next model round, given the
   * plan's normal limit. Never influenced by the client request.
   */
  resolveMaxOutputTokens?(planMaxTokens: number): number;
}
