import "server-only";

import type { AIProviderId } from "@/config/models";
import { estimateCodeTokens } from "@/lib/ai/code-tokens";

/**
 * Output budgeting and completeness checks for `github_propose_edit`.
 * Normal chat and Studio output limits are never affected by this module.
 */

/** Documented maximum output tokens for providers that can run connector tools. */
const PROVIDER_MAX_OUTPUT_TOKENS: Partial<Record<AIProviderId, number>> = {
  gemini: 65_536,
};

/** Default ceiling for one edit round; fits any file `github_read_file` can return (64 KiB). */
export const CONNECTOR_EDIT_MAX_OUTPUT_TOKENS = 32_768;
/** Budget before any file is read, so small new files can still be proposed. */
export const CONNECTOR_EDIT_MIN_OUTPUT_TOKENS = 4_096;
/** Room for the title, description, hidden reasoning and a short preface. */
const EDIT_OVERHEAD_TOKENS = 2_048;
/** JSON escaping plus growth of the edited files. */
const EDIT_GROWTH_FACTOR = 1.25;

/**
 * Server-side ceiling for one edit round. `CONNECTOR_EDIT_MAX_OUTPUT_TOKENS`
 * may tune it, but it never exceeds what the provider supports.
 */
export function resolveConnectorEditTokenCap(
  provider: AIProviderId,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const configured = Number(env.CONNECTOR_EDIT_MAX_OUTPUT_TOKENS);
  const wanted =
    Number.isInteger(configured) && configured > 0 ? configured : CONNECTOR_EDIT_MAX_OUTPUT_TOKENS;
  return Math.min(wanted, PROVIDER_MAX_OUTPUT_TOKENS[provider] ?? CONNECTOR_EDIT_MIN_OUTPUT_TOKENS);
}

/** Output tokens needed to return files of `fileTokens` tokens in full. */
export function requiredEditTokens(fileTokens: number): number {
  return Math.ceil(fileTokens * EDIT_GROWTH_FACTOR) + EDIT_OVERHEAD_TOKENS;
}

/** Budget for the next model round: never below the plan limit, never above `cap`. */
export function computeEditOutputBudget(params: {
  readonly planMaxTokens: number;
  readonly readFileTokens: number;
  readonly cap: number;
}): number {
  const wanted =
    params.readFileTokens > 0
      ? Math.max(CONNECTOR_EDIT_MIN_OUTPUT_TOKENS, requiredEditTokens(params.readFileTokens))
      : CONNECTOR_EDIT_MIN_OUTPUT_TOKENS;
  return Math.max(params.planMaxTokens, Math.min(wanted, params.cap));
}

/** Lines of a file the model has seen this turn, plus its estimated full size. */
export interface FileReadCoverage {
  readonly totalLines: number;
  readonly seen: ReadonlySet<number>;
  readonly estimatedTokens: number;
}

export function mergeFileRead(
  previous: FileReadCoverage | undefined,
  read: {
    readonly startLine: number;
    readonly endLine: number;
    readonly totalLines: number;
    readonly content: string;
  },
): FileReadCoverage {
  const seen = new Set(previous?.totalLines === read.totalLines ? previous.seen : []);
  for (let line = read.startLine; line <= read.endLine; line += 1) seen.add(line);
  const lines = Math.max(1, read.endLine - read.startLine + 1);
  const scaled = Math.ceil(estimateCodeTokens(read.content) * Math.max(1, read.totalLines / lines));
  return {
    totalLines: read.totalLines,
    seen,
    estimatedTokens: Math.max(previous?.estimatedTokens ?? 0, scaled),
  };
}

export function isFullyRead(coverage: FileReadCoverage): boolean {
  return coverage.seen.size >= coverage.totalLines;
}

/** Comment lines that stand in for omitted code, e.g. `// ... rest of the file unchanged`. */
const ELISION_LINE =
  /^\s*(?:\/\/|#|\/\*+|\{\/\*|<!--|--|;)\s*(?:(?:\.{3}|…)\s*\(?\s*(?:the\s+)?(?:rest|remaining|existing|previous|unchanged|same|other)\b|\(?(?:the\s+)?(?:rest|remainder)\s+of\s+(?:the\s+|this\s+|your\s+)?(?:code|file|content|function|component|class|implementation)\b.*(?:unchanged|same|here|as before|(?:\.{3}|…)))/i;

/** First placeholder line in `content` that is not already in the original file. */
export function findElidedLine(content: string, original: string | null): string | null {
  const existing = new Set((original ?? "").split("\n").map((line) => line.trim()));
  for (const line of content.split("\n")) {
    if (line.length <= 300 && ELISION_LINE.test(line) && !existing.has(line.trim())) {
      return line.trim();
    }
  }
  return null;
}
