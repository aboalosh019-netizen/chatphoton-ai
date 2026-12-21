import "server-only";

import type { FunctionDeclaration } from "@google/genai";

import { BUILT_IN_FUNCTION_TOOLS } from "@/lib/ai/tools/built-in-tools";
import type {
  ScopedFunctionTool,
  ServerFunctionTool,
  ToolExecutionContext,
  ToolExecutionResult,
} from "@/lib/ai/tools/types";
import type { AIToolId } from "@/types/chat";

export interface ResolvedToolSet {
  readonly enabledIds: readonly AIToolId[];
  readonly useGoogleSearch: boolean;
  readonly functionDeclarations: FunctionDeclaration[];
  readonly functionToolsByName: ReadonlyMap<string, ServerFunctionTool<unknown>>;
}

const TOOL_BY_ID = new Map<AIToolId, ServerFunctionTool<unknown>>(
  BUILT_IN_FUNCTION_TOOLS.map((tool) => [
    tool.id,
    tool as unknown as ServerFunctionTool<unknown>,
  ]),
);

export function resolveToolSet(
  requestedIds: readonly AIToolId[] | undefined,
): ResolvedToolSet {
  const uniqueIds = Array.from(new Set(requestedIds ?? []));
  const useGoogleSearch = uniqueIds.includes("web_search");

  const functionDeclarations: FunctionDeclaration[] = [];
  const functionToolsByName = new Map<string, ServerFunctionTool<unknown>>();

  for (const id of uniqueIds) {
    const fnTool = TOOL_BY_ID.get(id);
    if (!fnTool) continue;
    functionDeclarations.push(fnTool.declaration);
    functionToolsByName.set(fnTool.functionName, fnTool);
  }

  return {
    enabledIds: uniqueIds,
    useGoogleSearch,
    functionDeclarations,
    functionToolsByName,
  };
}

export async function executeRegisteredToolCall(params: {
  readonly toolSet: ResolvedToolSet;
  readonly functionName: string;
  readonly rawArgs: Record<string, unknown> | undefined;
  readonly context: ToolExecutionContext;
}): Promise<ToolExecutionResult & { readonly durationMs: number }> {
  const startedAt = Date.now();
  const tool = params.toolSet.functionToolsByName.get(params.functionName);

  if (!tool) {
    return {
      ok: false,
      output: {
        error: `Tool "${params.functionName}" is not enabled for this request.`,
      },
      summary: `Tool "${params.functionName}" unavailable`,
      durationMs: Date.now() - startedAt,
    };
  }

  const parsedArgs = tool.argsSchema.safeParse(params.rawArgs ?? {});
  if (!parsedArgs.success) {
    const issueMsg =
      parsedArgs.error.issues[0]?.message ?? "Invalid tool arguments.";
    return {
      ok: false,
      output: { error: issueMsg },
      summary: issueMsg,
      durationMs: Date.now() - startedAt,
    };
  }

  try {
    const result = await tool.execute(parsedArgs.data, params.context);
    return {
      ...result,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    const safeMsg =
      err instanceof Error ? err.message : "Tool execution failed.";
    return {
      ok: false,
      output: { error: safeMsg },
      summary: safeMsg,
      durationMs: Date.now() - startedAt,
    };
  }
}

/**
 * Executes a request-scoped tool with timing and a final safety net so a
 * thrown error never escapes into the provider loop.
 */
export async function executeScopedToolCall(
  tool: ScopedFunctionTool,
  rawArgs: Record<string, unknown> | undefined,
  context: ToolExecutionContext,
): Promise<ToolExecutionResult & { readonly durationMs: number }> {
  const startedAt = Date.now();
  try {
    const result = await tool.execute(rawArgs ?? {}, context);
    return { ...result, durationMs: Date.now() - startedAt };
  } catch {
    return {
      ok: false,
      output: { error: "Tool execution failed." },
      summary: "Tool execution failed.",
      durationMs: Date.now() - startedAt,
    };
  }
}
