/**
 * Deterministic `SEARCH/REPLACE` patch parser and atomic patch applier
 * for ChatPhoton AI Artifact repair (Phase 1).
 *
 * Supported block grammar:
 * ```
 * <<<<<<< SEARCH
 * exact original text
 * =======
 * replacement text
 * >>>>>>> REPLACE
 * ```
 *
 * Guarantees:
 * - Strict marker validation: rejects incomplete, malformed, nested, or duplicate markers.
 * - Rejects empty responses, responses with no patch blocks (no full-file fallback in Phase 1),
 *   empty/whitespace-only `SEARCH` blocks, missing targets, duplicate/ambiguous targets,
 *   overlapping/conflicting spans, and no-op patches.
 * - Resolves every `SEARCH` block against the exact same unmodified original source before
 *   applying any change, and returns zero partial modifications on failure.
 * - Preserves LF / CRLF line endings without fuzzy whitespace matching.
 * - Note: patch application validates structural search/replace determinism only; it does not
 *   claim HTML or SVG semantic/rendering validity.
 */

export const PATCH_SEARCH_MARKER = "<<<<<<< SEARCH";
export const PATCH_DIVIDER_MARKER = "=======";
export const PATCH_REPLACE_MARKER = ">>>>>>> REPLACE";

export type LineEnding = "\n" | "\r\n";

export type RepairPatchErrorCode =
  | "EMPTY_RESPONSE"
  | "NO_PATCH_BLOCKS"
  | "MALFORMED_PATCH"
  | "EMPTY_SEARCH_BLOCK"
  | "SEARCH_NOT_FOUND"
  | "AMBIGUOUS_SEARCH"
  | "OVERLAPPING_PATCHES"
  | "NO_OP_PATCH";

export interface RepairPatchError {
  readonly code: RepairPatchErrorCode;
  readonly message: string;
  readonly blockIndex?: number;
  readonly line?: number;
  readonly matchCount?: number;
}

export interface SearchReplaceBlock {
  readonly blockIndex: number;
  readonly search: string;
  readonly replace: string;
  readonly startLine: number;
  readonly endLine: number;
}

export type ParseSearchReplaceResult =
  | {
      readonly ok: true;
      readonly blocks: readonly SearchReplaceBlock[];
    }
  | {
      readonly ok: false;
      readonly error: RepairPatchError;
    };

export interface AppliedPatchSpan {
  readonly blockIndex: number;
  readonly originalStart: number;
  readonly originalEnd: number;
  readonly lineEnding: LineEnding;
}

export interface ApplyRepairPatchSuccess {
  readonly ok: true;
  readonly code: string;
  readonly appliedCount: number;
  readonly appliedPatches: readonly AppliedPatchSpan[];
  readonly lineEnding: LineEnding;
}

export interface ApplyRepairPatchFailure {
  readonly ok: false;
  readonly error: RepairPatchError;
}

export type ApplyRepairPatchResult =
  | ApplyRepairPatchSuccess
  | ApplyRepairPatchFailure;

interface ScannedLine {
  readonly text: string;
  readonly eol: LineEnding | "";
  readonly lineNumber: number;
}

interface ResolvedPatchPlan {
  readonly blockIndex: number;
  readonly startLine: number;
  readonly originalStart: number;
  readonly originalEnd: number;
  readonly effectiveReplace: string;
  readonly lineEnding: LineEnding;
}

const FENCE_LINE_REGEX = /^\s*```[a-zA-Z0-9_-]*\s*$/;

/**
 * Detects suspicious/malformed marker lines outside or inside blocks (e.g. 6 `<` or `>`,
 * `======`, `<<<<<<< HEAD`, `<<<<<<< SEARCH extra`, `>>>>>>>`, etc.) without false-positiving
 * on valid HTML tags, JS comparison operators, or comments.
 */
const OUTSIDE_MARKER_LIKE_REGEX =
  /^\s*(?:<{2,}|={3,}|>{2,}|(?:SEARCH|REPLACE)\s*$)/i;

const INSIDE_BROKEN_MARKER_REGEX =
  /^\s*(?:<{4,}\s*(?:SEARCH\b.*|HEAD\b.*)?|={4,6}|={8,}|={7}\s+\S.*|>{4,}\s*(?:REPLACE\b.*)?)$/;

function scanLines(input: string): readonly ScannedLine[] {
  const lines: ScannedLine[] = [];
  let cursor = 0;
  let lineNumber = 1;

  while (cursor < input.length) {
    const nlIndex = input.indexOf("\n", cursor);
    if (nlIndex === -1) {
      lines.push({
        text: input.slice(cursor),
        eol: "",
        lineNumber,
      });
      break;
    }

    const isCrlf = nlIndex > cursor && input.charCodeAt(nlIndex - 1) === 13;
    const textEnd = isCrlf ? nlIndex - 1 : nlIndex;
    lines.push({
      text: input.slice(cursor, textEnd),
      eol: isCrlf ? "\r\n" : "\n",
      lineNumber,
    });
    cursor = nlIndex + 1;
    lineNumber += 1;
  }

  return lines;
}

function joinCapturedBlockLines(lines: readonly ScannedLine[]): string {
  if (lines.length === 0) {
    return "";
  }
  let result = "";
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) {
      continue;
    }
    result += line.text;
    if (i < lines.length - 1) {
      result += line.eol;
    }
  }
  return result;
}

/**
 * Detects the dominant line-ending convention (`\n` vs `\r\n`) of a source string.
 */
export function detectDominantLineEnding(source: string): LineEnding {
  let crlfCount = 0;
  let bareLfCount = 0;

  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) {
      if (i > 0 && source.charCodeAt(i - 1) === 13) {
        crlfCount += 1;
      } else {
        bareLfCount += 1;
      }
    }
  }

  return crlfCount > 0 && crlfCount >= bareLfCount ? "\r\n" : "\n";
}

function alignLineEndingsOnly(text: string, targetEol: LineEnding): string {
  return text.replace(/\r\n|\n/g, targetEol);
}

function findAllExactOccurrences(haystack: string, needle: string): readonly number[] {
  if (needle.length === 0 || haystack.length < needle.length) {
    return [];
  }

  const indices: number[] = [];
  let fromIndex = 0;

  while (fromIndex <= haystack.length - needle.length) {
    const matchIndex = haystack.indexOf(needle, fromIndex);
    if (matchIndex === -1) {
      break;
    }
    indices.push(matchIndex);
    fromIndex = matchIndex + 1;
  }

  return indices;
}

/**
 * Strictly parses one or more `SEARCH/REPLACE` patch blocks from an AI repair response.
 */
export function parseSearchReplaceBlocks(
  rawResponse: string,
): ParseSearchReplaceResult {
  if (typeof rawResponse !== "string" || rawResponse.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: "EMPTY_RESPONSE",
        message: "Patch response is empty.",
      },
    };
  }

  const lines = scanLines(rawResponse);
  const blocks: SearchReplaceBlock[] = [];

  let state: "OUTSIDE" | "IN_SEARCH" | "IN_REPLACE" = "OUTSIDE";
  let blockStartLine = 0;
  let searchLines: ScannedLine[] = [];
  let replaceLines: ScannedLine[] = [];
  let inMarkdownFence = false;
  let fenceStartLine = 0;
  let nonEmptyOutsideLine: ScannedLine | null = null;

  for (const line of lines) {
    // Reject bare CR (`\r` not followed by `\n`) on marker lines to avoid ambiguous line boundaries.
    if (line.text.includes("\r")) {
      return {
        ok: false,
        error: {
          code: "MALFORMED_PATCH",
          line: line.lineNumber,
          message: `Unsupported bare carriage-return line ending at line ${line.lineNumber}.`,
        },
      };
    }

    if (state === "OUTSIDE") {
      if (line.text === PATCH_SEARCH_MARKER) {
        if (nonEmptyOutsideLine !== null) {
          return {
            ok: false,
            error: {
              code: "MALFORMED_PATCH",
              line: nonEmptyOutsideLine.lineNumber,
              message: `Unexpected content outside SEARCH/REPLACE block at line ${nonEmptyOutsideLine.lineNumber}.`,
            },
          };
        }
        state = "IN_SEARCH";
        blockStartLine = line.lineNumber;
        searchLines = [];
        replaceLines = [];
        continue;
      }

      if (
        line.text === PATCH_DIVIDER_MARKER ||
        line.text === PATCH_REPLACE_MARKER
      ) {
        return {
          ok: false,
          error: {
            code: "MALFORMED_PATCH",
            line: line.lineNumber,
            message: `Unexpected '${line.text}' marker outside an active SEARCH/REPLACE block at line ${line.lineNumber}.`,
          },
        };
      }

      if (FENCE_LINE_REGEX.test(line.text)) {
        if (!inMarkdownFence) {
          inMarkdownFence = true;
          fenceStartLine = line.lineNumber;
        } else {
          inMarkdownFence = false;
        }
        continue;
      }

      if (line.text.trim().length === 0) {
        continue;
      }

      if (OUTSIDE_MARKER_LIKE_REGEX.test(line.text)) {
        return {
          ok: false,
          error: {
            code: "MALFORMED_PATCH",
            line: line.lineNumber,
            message: `Malformed patch marker at line ${line.lineNumber}.`,
          },
        };
      }

      if (blocks.length > 0) {
        return {
          ok: false,
          error: {
            code: "MALFORMED_PATCH",
            line: line.lineNumber,
            message: `Unexpected trailing content outside SEARCH/REPLACE block at line ${line.lineNumber}.`,
          },
        };
      }

      if (nonEmptyOutsideLine === null) {
        nonEmptyOutsideLine = line;
      }
      continue;
    }

    if (state === "IN_SEARCH") {
      if (line.text === PATCH_DIVIDER_MARKER) {
        state = "IN_REPLACE";
        continue;
      }

      if (
        line.text === PATCH_SEARCH_MARKER ||
        line.text === PATCH_REPLACE_MARKER
      ) {
        return {
          ok: false,
          error: {
            code: "MALFORMED_PATCH",
            blockIndex: blocks.length,
            line: line.lineNumber,
            message: `Unexpected '${line.text}' inside SEARCH section (missing '${PATCH_DIVIDER_MARKER}') at line ${line.lineNumber}.`,
          },
        };
      }

      if (INSIDE_BROKEN_MARKER_REGEX.test(line.text)) {
        return {
          ok: false,
          error: {
            code: "MALFORMED_PATCH",
            blockIndex: blocks.length,
            line: line.lineNumber,
            message: `Malformed patch marker inside SEARCH section at line ${line.lineNumber}.`,
          },
        };
      }

      searchLines.push(line);
      continue;
    }

    // state === "IN_REPLACE"
    if (line.text === PATCH_REPLACE_MARKER) {
      const searchText = joinCapturedBlockLines(searchLines);
      const replaceText = joinCapturedBlockLines(replaceLines);

      if (searchLines.length === 0 || searchText.trim().length === 0) {
        return {
          ok: false,
          error: {
            code: "EMPTY_SEARCH_BLOCK",
            blockIndex: blocks.length,
            line: blockStartLine,
            message: `SEARCH block #${blocks.length + 1} (line ${blockStartLine}) cannot be empty.`,
          },
        };
      }

      blocks.push({
        blockIndex: blocks.length,
        search: searchText,
        replace: replaceText,
        startLine: blockStartLine,
        endLine: line.lineNumber,
      });

      state = "OUTSIDE";
      searchLines = [];
      replaceLines = [];
      continue;
    }

    if (
      line.text === PATCH_SEARCH_MARKER ||
      line.text === PATCH_DIVIDER_MARKER
    ) {
      return {
        ok: false,
        error: {
          code: "MALFORMED_PATCH",
          blockIndex: blocks.length,
          line: line.lineNumber,
          message: `Unexpected '${line.text}' inside REPLACE section (missing '${PATCH_REPLACE_MARKER}') at line ${line.lineNumber}.`,
        },
      };
    }

    if (INSIDE_BROKEN_MARKER_REGEX.test(line.text)) {
      return {
        ok: false,
        error: {
          code: "MALFORMED_PATCH",
          blockIndex: blocks.length,
          line: line.lineNumber,
          message: `Malformed patch marker inside REPLACE section at line ${line.lineNumber}.`,
        },
      };
    }

    replaceLines.push(line);
  }

  if (state !== "OUTSIDE") {
    return {
      ok: false,
      error: {
        code: "MALFORMED_PATCH",
        blockIndex: blocks.length,
        line: blockStartLine,
        message: `Unclosed SEARCH/REPLACE block starting at line ${blockStartLine}.`,
      },
    };
  }

  if (inMarkdownFence && blocks.length > 0) {
    return {
      ok: false,
      error: {
        code: "MALFORMED_PATCH",
        line: fenceStartLine,
        message: `Unclosed markdown code fence starting at line ${fenceStartLine}.`,
      },
    };
  }

  if (blocks.length === 0) {
    return {
      ok: false,
      error: {
        code: "NO_PATCH_BLOCKS",
        line: nonEmptyOutsideLine?.lineNumber ?? 1,
        message:
          "Response does not contain any valid SEARCH/REPLACE patch blocks (full-file replacement is unsupported).",
      },
    };
  }

  return {
    ok: true,
    blocks,
  };
}

/**
 * Validates and atomically applies pre-parsed `SEARCH/REPLACE` blocks against `originalSource`.
 *
 * Every block is resolved against the same unmodified `originalSource` prior to applying any edit.
 * On any failure, returns `{ ok: false, error }` with no partially modified source.
 */
export function applyParsedSearchReplaceBlocks(
  originalSource: string,
  blocks: readonly SearchReplaceBlock[],
): ApplyRepairPatchResult {
  if (blocks.length === 0) {
    return {
      ok: false,
      error: {
        code: "NO_PATCH_BLOCKS",
        message: "At least one SEARCH/REPLACE block is required.",
      },
    };
  }

  const dominantEol = detectDominantLineEnding(originalSource);
  const plans: ResolvedPatchPlan[] = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!block) {
      continue;
    }

    if (block.search.length === 0 || block.search.trim().length === 0) {
      return {
        ok: false,
        error: {
          code: "EMPTY_SEARCH_BLOCK",
          blockIndex: block.blockIndex,
          line: block.startLine,
          message: `SEARCH block #${block.blockIndex + 1} cannot be empty.`,
        },
      };
    }

    let effectiveSearch = block.search;
    let regionEol: LineEnding = block.search.includes("\n")
      ? detectDominantLineEnding(block.search)
      : dominantEol;
    let matches = findAllExactOccurrences(originalSource, effectiveSearch);

    // If verbatim failed solely due to LF vs CRLF difference across lines, align line endings only.
    if (matches.length === 0 && block.search.includes("\n")) {
      const alignedSearch = alignLineEndingsOnly(block.search, dominantEol);
      if (alignedSearch !== block.search) {
        const alignedMatches = findAllExactOccurrences(
          originalSource,
          alignedSearch,
        );
        if (alignedMatches.length > 0) {
          effectiveSearch = alignedSearch;
          regionEol = dominantEol;
          matches = alignedMatches;
        }
      }
    }

    if (matches.length === 0) {
      return {
        ok: false,
        error: {
          code: "SEARCH_NOT_FOUND",
          blockIndex: block.blockIndex,
          line: block.startLine,
          matchCount: 0,
          message: `SEARCH block #${block.blockIndex + 1} did not match any location in the Artifact source.`,
        },
      };
    }

    if (matches.length > 1) {
      return {
        ok: false,
        error: {
          code: "AMBIGUOUS_SEARCH",
          blockIndex: block.blockIndex,
          line: block.startLine,
          matchCount: matches.length,
          message: `SEARCH block #${block.blockIndex + 1} matched ${matches.length} locations; each SEARCH block must match uniquely.`,
        },
      };
    }

    const matchStart = matches[0]!;
    const matchEnd = matchStart + effectiveSearch.length;
    const effectiveReplace = alignLineEndingsOnly(block.replace, regionEol);
    const matchedOriginal = originalSource.slice(matchStart, matchEnd);

    if (matchedOriginal === effectiveReplace) {
      return {
        ok: false,
        error: {
          code: "NO_OP_PATCH",
          blockIndex: block.blockIndex,
          line: block.startLine,
          message: `SEARCH/REPLACE block #${block.blockIndex + 1} produces no change.`,
        },
      };
    }

    plans.push({
      blockIndex: block.blockIndex,
      startLine: block.startLine,
      originalStart: matchStart,
      originalEnd: matchEnd,
      effectiveReplace,
      lineEnding: regionEol,
    });
  }

  const sortedPlans = [...plans].sort(
    (a, b) =>
      a.originalStart - b.originalStart ||
      a.originalEnd - b.originalEnd ||
      a.blockIndex - b.blockIndex,
  );

  for (let i = 1; i < sortedPlans.length; i += 1) {
    const prev = sortedPlans[i - 1]!;
    const curr = sortedPlans[i]!;
    if (curr.originalStart < prev.originalEnd) {
      return {
        ok: false,
        error: {
          code: "OVERLAPPING_PATCHES",
          blockIndex: curr.blockIndex,
          line: curr.startLine,
          message: `SEARCH block #${curr.blockIndex + 1} overlaps with SEARCH block #${prev.blockIndex + 1}.`,
        },
      };
    }
  }

  let cursor = 0;
  let patchedCode = "";
  const appliedPatches: AppliedPatchSpan[] = [];

  for (const plan of sortedPlans) {
    patchedCode += originalSource.slice(cursor, plan.originalStart);
    patchedCode += plan.effectiveReplace;
    cursor = plan.originalEnd;
    appliedPatches.push({
      blockIndex: plan.blockIndex,
      originalStart: plan.originalStart,
      originalEnd: plan.originalEnd,
      lineEnding: plan.lineEnding,
    });
  }
  patchedCode += originalSource.slice(cursor);

  if (patchedCode === originalSource) {
    return {
      ok: false,
      error: {
        code: "NO_OP_PATCH",
        message: "Combined SEARCH/REPLACE blocks produced no net change.",
      },
    };
  }

  return {
    ok: true,
    code: patchedCode,
    appliedCount: appliedPatches.length,
    appliedPatches,
    lineEnding: dominantEol,
  };
}

/**
 * Parses `rawPatchResponse` and atomically applies all validated `SEARCH/REPLACE` blocks
 * to `originalSource`.
 */
export function applyArtifactRepairPatches(
  originalSource: string,
  rawPatchResponse: string,
): ApplyRepairPatchResult {
  const parsed = parseSearchReplaceBlocks(rawPatchResponse);
  if (!parsed.ok) {
    return parsed;
  }
  return applyParsedSearchReplaceBlocks(originalSource, parsed.blocks);
}
