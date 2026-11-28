import type { AIToolId } from "@/types/chat";

export interface AIToolCatalogEntry {
  readonly id: AIToolId;
  readonly kind: "gemini-native" | "function";
  /** Underlying Gemini function name when `kind === "function"`. */
  readonly functionName?: string;
  readonly defaultEnabled: boolean;
}

export const AI_TOOLS_CATALOG = [
  {
    id: "web_search",
    kind: "gemini-native",
    defaultEnabled: false,
  },
  {
    id: "url_reader",
    kind: "function",
    functionName: "read_public_url",
    defaultEnabled: true,
  },
  {
    id: "calculator",
    kind: "function",
    functionName: "evaluate_math",
    defaultEnabled: true,
  },
  {
    id: "datetime",
    kind: "function",
    functionName: "get_current_datetime",
    defaultEnabled: true,
  },
  {
    id: "structured_analyzer",
    kind: "function",
    functionName: "inspect_structured_data",
    defaultEnabled: true,
  },
] as const satisfies readonly AIToolCatalogEntry[];

export const DEFAULT_ENABLED_TOOLS: readonly AIToolId[] = AI_TOOLS_CATALOG.filter(
  (t) => t.defaultEnabled,
).map((t) => t.id);

const TOOL_ID_SET = new Set<string>(AI_TOOLS_CATALOG.map((t) => t.id));

export function isAllowedToolId(value: string): value is AIToolId {
  return TOOL_ID_SET.has(value);
}

const FUNCTION_NAME_TO_TOOL_ID = new Map<string, AIToolId>(
  AI_TOOLS_CATALOG.flatMap((t): ReadonlyArray<readonly [string, AIToolId]> =>
    "functionName" in t ? [[t.functionName, t.id]] : [],
  ),
);

export function resolveToolIdFromFunctionName(
  name: string,
): AIToolId | undefined {
  if (isAllowedToolId(name)) return name;
  return FUNCTION_NAME_TO_TOOL_ID.get(name);
}
