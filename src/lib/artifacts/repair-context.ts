/**
 * Pure, deterministic console-error normalizer and bounded source-context builder
 * for ChatPhoton AI Artifact repair.
 *
 * Iframe bridge line-offset note (inspected in `src/components/chat/artifact-preview-panel.tsx`):
 * `ArtifactPreviewPanel` constructs `iframe[srcDoc]` by injecting `CSP_META` + a 53-line
 * `CONSOLE_BRIDGE_SCRIPT` at structure-dependent positions (`</head>`, `<head>`, `<html>`,
 * or document wrapper), plus a 7-line `RESET_CSS` for HTML fragments and a multi-line flex
 * wrapper around `code.trim()` for SVG. Because:
 *   1. The offset varies within the same document (0 lines before `</head>` vs. +53 lines after
 *      `</head>`, +60 lines for fragments, and trim-dependent for SVG), and
 *   2. Those private UI wrapper constants are not exported in Phase 1,
 * this module NEVER guesses an `about:srcdoc` line offset. When `iframeLineOffset` is omitted
 * or `null`, original line numbers in normalized error text are preserved verbatim and
 * `iframeOffsetStatus` is `"unknown"`, falling back to bounded full/head+tail source context
 * unless caller-verified line references or an explicit `iframeLineOffset` are supplied.
 */

export const DEFAULT_MAX_NORMALIZED_ERRORS = 10;
export const DEFAULT_MAX_SINGLE_ERROR_CHARS = 400;
export const DEFAULT_MAX_TOTAL_ERROR_CHARS = 2_000;
export const DEFAULT_CONTEXT_WINDOW_RADIUS = 12;
export const DEFAULT_REPAIR_CONTEXT_CHAR_BUDGET = 24_000;

export const ERROR_TRUNCATION_SUFFIX = " …[truncated]";
export const COMPACT_OMISSION_MARKER = "[...omitted]";

const MAX_LINE_REF_SCAN_CHARS_PER_ERROR = 16_384;

/**
 * Matches conservative `about:srcdoc:<line>` or `about:srcdoc:<line>:<col>` coordinates
 * emitted by Chromium, Firefox (`fn@about:srcdoc:L:C`), WebKit, and `window.onerror`.
 *
 * Rejects:
 * - line `0` (e.g. `about:srcdoc:0:0` from failed resource events) and negative numbers
 * - decimals (`about:srcdoc:12.5:1`), trailing identifier garbage (`about:srcdoc:12abc`),
 *   and >7-digit line numbers
 * - external URLs (`https://...`) and query parameters (`?ref=about:srcdoc:10:2`)
 * - `<anonymous>:1:1` dynamic `eval` inner coordinates
 */
const SRCDOC_LINE_REF_REGEX =
  /(?:^|[\s(@])about:srcdoc:([1-9]\d{0,6})(?::([1-9]\d{0,6}|0))?(?=$|[\s),;\]]|\.(?!\d))/g;

const DISALLOWED_CONTROL_CHARS_REGEX =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export type IframeOffsetStatus = "known" | "unknown";

export type SourceContextMode =
  | "full"
  | "windowed"
  | "fallback"
  | "budget-clamped";

export interface SrcDocLineReference {
  readonly rawLine: number;
  readonly column: number | null;
  readonly mappedSourceLine: number | null;
  readonly isReliableSourceLine: boolean;
}

export interface NormalizeConsoleErrorsOptions {
  readonly maxErrors?: number;
  readonly maxSingleErrorChars?: number;
  readonly maxTotalChars?: number;
}

export interface NormalizedConsoleErrorsResult {
  readonly errors: readonly string[];
  readonly formattedErrors: string;
  readonly totalChars: number;
  readonly droppedEmptyCount: number;
  readonly deduplicatedCount: number;
  readonly omittedCount: number;
  readonly truncatedEntryCount: number;
}

export interface OmittedLineRange {
  readonly startLine: number;
  readonly endLine: number;
}

export interface BuildSourceContextOptions {
  readonly maxChars: number;
  readonly reliableSourceLines?: readonly number[];
  readonly windowRadius?: number;
}

export interface SourceContextResult {
  readonly context: string;
  readonly mode: SourceContextMode;
  readonly totalLines: number;
  readonly includedLines: number;
  readonly truncated: boolean;
  readonly omittedRanges: readonly OmittedLineRange[];
}

export interface BuildArtifactRepairContextInput {
  readonly code: string;
  readonly errors: readonly string[];
  readonly maxChars?: number;
  readonly iframeLineOffset?: number | null;
  readonly reliableSourceLines?: readonly number[];
  readonly windowRadius?: number;
  readonly maxErrors?: number;
  readonly maxSingleErrorChars?: number;
  readonly maxTotalErrorChars?: number;
}

export interface ArtifactRepairContextResult {
  readonly formattedContext: string;
  readonly charBudget: number;
  readonly normalizedErrors: NormalizedConsoleErrorsResult;
  readonly lineReferences: readonly SrcDocLineReference[];
  readonly reliableSourceLines: readonly number[];
  readonly iframeOffsetStatus: IframeOffsetStatus;
  readonly sourceContext: SourceContextResult;
}

interface LineWindow {
  startLine: number;
  endLine: number;
}

function toSafeNonNegativeInt(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.floor(value));
}

/**
 * Clamps `text` strictly to `maxChars` with an explicit truncation/omission marker,
 * guaranteeing `result.value.length <= Math.max(0, Math.floor(maxChars))` even for tiny budgets.
 */
export function clampWithOmissionMarker(
  text: string,
  maxChars: number,
  preferredSuffix: string = ` ${COMPACT_OMISSION_MARKER}`,
): { readonly value: string; readonly truncated: boolean } {
  const budget = Math.max(0, Math.floor(maxChars));
  if (budget === 0) {
    return { value: "", truncated: text.length > 0 };
  }
  if (text.length <= budget) {
    return { value: text, truncated: false };
  }
  if (budget > preferredSuffix.length) {
    return {
      value: text.slice(0, budget - preferredSuffix.length) + preferredSuffix,
      truncated: true,
    };
  }
  if (budget > COMPACT_OMISSION_MARKER.length) {
    const inlineSuffix = ` ${COMPACT_OMISSION_MARKER}`;
    if (budget > inlineSuffix.length) {
      return {
        value: text.slice(0, budget - inlineSuffix.length) + inlineSuffix,
        truncated: true,
      };
    }
    return {
      value: COMPACT_OMISSION_MARKER,
      truncated: true,
    };
  }
  if (budget === COMPACT_OMISSION_MARKER.length) {
    return { value: COMPACT_OMISSION_MARKER, truncated: true };
  }
  if (budget >= 4) {
    return { value: `${text.slice(0, budget - 3)}...`, truncated: true };
  }
  return { value: ".".repeat(budget), truncated: true };
}

/**
 * Clamps an excerpt that is already known to be a PARTIAL view of the source (for example a
 * single numbered anchor line taken from a multi-line file). Unlike `clampWithOmissionMarker`,
 * an excerpt that happens to fit the budget is never returned bare when the budget can hold the
 * complete `COMPACT_OMISSION_MARKER`, so a partial excerpt can never look like complete source.
 *
 * - `budget < COMPACT_OMISSION_MARKER.length`: identical to `clampWithOmissionMarker` (no partial
 *   marker is ever emitted).
 * - Otherwise: `preferredSuffix` (which must contain the complete compact marker) is appended
 *   when it fits; if not, the excerpt is truncated with the same deterministic rules as
 *   `clampWithOmissionMarker`, which always yields the complete compact marker at this budget.
 * - Always satisfies `value.length <= Math.max(0, Math.floor(maxChars))`.
 */
function clampPartialExcerptWithOmissionMarker(
  excerpt: string,
  maxChars: number,
  preferredSuffix: string,
): string {
  const budget = Math.max(0, Math.floor(maxChars));
  if (budget < COMPACT_OMISSION_MARKER.length) {
    return clampWithOmissionMarker(excerpt, budget, preferredSuffix).value;
  }
  return clampWithOmissionMarker(
    `${excerpt}${preferredSuffix}`,
    budget,
    preferredSuffix,
  ).value;
}

/**
 * Normalizes a single raw console error string without mutating line numbers:
 * strips NUL/control bytes, normalizes CRLF/CR and tabs, collapses redundant spaces
 * and blank lines, and trims each line.
 */
export function normalizeSingleConsoleError(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) {
    return "";
  }

  const sanitized = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(DISALLOWED_CONTROL_CHARS_REGEX, "");

  const lines = sanitized.split("\n");
  const cleanedLines: string[] = [];

  for (const line of lines) {
    const collapsed = line.replace(/[ \f\v\u00A0]+/g, " ").trim();
    if (collapsed.length > 0) {
      cleanedLines.push(collapsed);
    }
  }

  return cleanedLines.join("\n");
}

/**
 * Normalizes, deduplicates (preserving first-seen order), and bounds an array of console errors
 * by error count, single-error character length, and total formatted character length.
 */
export function normalizeConsoleErrors(
  rawErrors: readonly unknown[],
  options?: NormalizeConsoleErrorsOptions,
): NormalizedConsoleErrorsResult {
  const maxErrors = toSafeNonNegativeInt(
    options?.maxErrors,
    DEFAULT_MAX_NORMALIZED_ERRORS,
  );
  const maxSingleErrorChars = toSafeNonNegativeInt(
    options?.maxSingleErrorChars,
    DEFAULT_MAX_SINGLE_ERROR_CHARS,
  );
  const maxTotalChars = toSafeNonNegativeInt(
    options?.maxTotalChars,
    DEFAULT_MAX_TOTAL_ERROR_CHARS,
  );

  if (!Array.isArray(rawErrors) || rawErrors.length === 0) {
    return {
      errors: [],
      formattedErrors: "",
      totalChars: 0,
      droppedEmptyCount: 0,
      deduplicatedCount: 0,
      omittedCount: 0,
      truncatedEntryCount: 0,
    };
  }

  let droppedEmptyCount = 0;
  let deduplicatedCount = 0;
  const seenFull = new Set<string>();
  const uniqueCleaned: string[] = [];

  for (const item of rawErrors) {
    const cleaned = normalizeSingleConsoleError(item);
    if (cleaned.length === 0) {
      droppedEmptyCount += 1;
      continue;
    }
    if (seenFull.has(cleaned)) {
      deduplicatedCount += 1;
      continue;
    }
    seenFull.add(cleaned);
    uniqueCleaned.push(cleaned);
  }

  if (maxErrors === 0 || maxSingleErrorChars === 0 || maxTotalChars === 0) {
    return {
      errors: [],
      formattedErrors: "",
      totalChars: 0,
      droppedEmptyCount,
      deduplicatedCount,
      omittedCount: uniqueCleaned.length,
      truncatedEntryCount: 0,
    };
  }

  const kept: string[] = [];
  const seenClamped = new Set<string>();
  let usedChars = 0;
  let omittedCount = 0;
  let truncatedEntryCount = 0;

  for (const candidate of uniqueCleaned) {
    if (kept.length >= maxErrors) {
      omittedCount += 1;
      continue;
    }

    const separatorCost = kept.length > 0 ? 1 : 0;
    const remainingTotal = maxTotalChars - usedChars - separatorCost;

    if (remainingTotal <= 0) {
      omittedCount += 1;
      continue;
    }

    // Avoid appending an unreadable 1-3 char fragment after already keeping earlier errors.
    if (kept.length > 0 && remainingTotal < Math.min(20, maxSingleErrorChars)) {
      omittedCount += 1;
      continue;
    }

    const entryBudget = Math.min(maxSingleErrorChars, remainingTotal);
    const clamped = clampWithOmissionMarker(
      candidate,
      entryBudget,
      ERROR_TRUNCATION_SUFFIX,
    );

    if (clamped.value.length === 0) {
      omittedCount += 1;
      continue;
    }

    if (seenClamped.has(clamped.value)) {
      deduplicatedCount += 1;
      continue;
    }

    seenClamped.add(clamped.value);
    if (clamped.truncated) {
      truncatedEntryCount += 1;
    }
    kept.push(clamped.value);
    usedChars += separatorCost + clamped.value.length;
  }

  const formattedErrors = kept.join("\n");

  return {
    errors: kept,
    formattedErrors,
    totalChars: formattedErrors.length,
    droppedEmptyCount,
    deduplicatedCount,
    omittedCount,
    truncatedEntryCount,
  };
}

function isVerifiedIframeOffset(offset: number | null | undefined): offset is number {
  return (
    typeof offset === "number" &&
    Number.isSafeInteger(offset) &&
    offset >= 0
  );
}

/**
 * Conservatively extracts `about:srcdoc:<line>(:<col>)?` references from error messages.
 *
 * When `iframeLineOffset` is omitted or `null`, `mappedSourceLine` is `null` and
 * `isReliableSourceLine` is `false` (preserving `rawLine` without guessing an offset).
 */
export function extractSrcDocLineReferences(
  errors: readonly unknown[],
  options?: {
    readonly iframeLineOffset?: number | null;
    readonly totalSourceLines?: number;
  },
): readonly SrcDocLineReference[] {
  if (!Array.isArray(errors) || errors.length === 0) {
    return [];
  }

  const offsetKnown = isVerifiedIframeOffset(options?.iframeLineOffset);
  const offsetValue = offsetKnown ? options.iframeLineOffset : null;
  const totalLines =
    typeof options?.totalSourceLines === "number" &&
    Number.isSafeInteger(options.totalSourceLines) &&
    options.totalSourceLines >= 0
      ? options.totalSourceLines
      : undefined;

  const refs: SrcDocLineReference[] = [];
  const seenKeys = new Set<string>();

  for (const rawEntry of errors) {
    if (typeof rawEntry !== "string" || rawEntry.length === 0) {
      continue;
    }

    const boundedSlice =
      rawEntry.length > MAX_LINE_REF_SCAN_CHARS_PER_ERROR
        ? rawEntry.slice(0, MAX_LINE_REF_SCAN_CHARS_PER_ERROR)
        : rawEntry;
    const cleaned = boundedSlice
      .replace(/\r\n?/g, "\n")
      .replace(DISALLOWED_CONTROL_CHARS_REGEX, "");

    SRCDOC_LINE_REF_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = SRCDOC_LINE_REF_REGEX.exec(cleaned)) !== null) {
      const lineStr = match[1];
      if (lineStr === undefined) {
        continue;
      }
      const rawLine = Number.parseInt(lineStr, 10);
      if (!Number.isSafeInteger(rawLine) || rawLine < 1) {
        continue;
      }

      const colStr = match[2];
      const parsedCol =
        colStr !== undefined ? Number.parseInt(colStr, 10) : null;
      const column =
        parsedCol !== null && Number.isSafeInteger(parsedCol) && parsedCol >= 0
          ? parsedCol
          : null;

      const dedupeKey = `${rawLine}:${column ?? ""}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      let mappedSourceLine: number | null = null;
      let isReliableSourceLine = false;

      if (offsetValue !== null) {
        const candidate = rawLine - offsetValue;
        const withinSource =
          candidate >= 1 && (totalLines === undefined || candidate <= totalLines);
        if (withinSource) {
          mappedSourceLine = candidate;
          isReliableSourceLine = true;
        }
      }

      refs.push({
        rawLine,
        column,
        mappedSourceLine,
        isReliableSourceLine,
      });
    }
  }

  return refs;
}

function formatNumberedLine(
  lineNumber: number,
  content: string,
  gutterWidth: number,
): string {
  return `${String(lineNumber).padStart(gutterWidth, " ")} | ${content}`;
}

function formatOmissionMarkerLine(
  startLine: number,
  endLine: number,
  gutterWidth: number,
): string {
  const count = endLine - startLine + 1;
  const gutterDots = ".".repeat(Math.min(3, gutterWidth)).padStart(gutterWidth, " ");
  return `${gutterDots} | ... [lines ${startLine}-${endLine} omitted (${count} ${count === 1 ? "line" : "lines"})]`;
}

function mergeLineWindows(windows: readonly LineWindow[]): LineWindow[] {
  if (windows.length === 0) {
    return [];
  }
  const sorted = [...windows].sort(
    (a, b) => a.startLine - b.startLine || a.endLine - b.endLine,
  );
  const merged: LineWindow[] = [];

  for (const win of sorted) {
    const last = merged[merged.length - 1];
    if (!last) {
      merged.push({ startLine: win.startLine, endLine: win.endLine });
    } else if (win.startLine <= last.endLine + 1) {
      last.endLine = Math.max(last.endLine, win.endLine);
    } else {
      merged.push({ startLine: win.startLine, endLine: win.endLine });
    }
  }

  return merged;
}

function renderMergedWindows(
  formattedLines: readonly string[],
  windows: readonly LineWindow[],
  gutterWidth: number,
): {
  readonly text: string;
  readonly includedLines: number;
  readonly omittedRanges: readonly OmittedLineRange[];
} {
  const totalLines = formattedLines.length;
  const outputSegments: string[] = [];
  const omittedRanges: OmittedLineRange[] = [];
  let includedLines = 0;
  let cursor = 1;

  for (const win of windows) {
    if (win.startLine > cursor) {
      const gapEnd = win.startLine - 1;
      omittedRanges.push({ startLine: cursor, endLine: gapEnd });
      outputSegments.push(formatOmissionMarkerLine(cursor, gapEnd, gutterWidth));
    }

    for (let lineNum = win.startLine; lineNum <= win.endLine; lineNum += 1) {
      const formatted = formattedLines[lineNum - 1];
      if (formatted !== undefined) {
        outputSegments.push(formatted);
        includedLines += 1;
      }
    }

    cursor = win.endLine + 1;
  }

  if (cursor <= totalLines) {
    omittedRanges.push({ startLine: cursor, endLine: totalLines });
    outputSegments.push(formatOmissionMarkerLine(cursor, totalLines, gutterWidth));
  }

  return {
    text: outputSegments.join("\n"),
    includedLines,
    omittedRanges,
  };
}

function buildTinyOrSingleLineClampedContext(
  formattedLines: readonly string[],
  anchorLineNumber: number,
  gutterWidth: number,
  budget: number,
): SourceContextResult {
  const totalLines = formattedLines.length;
  const anchorText = formattedLines[anchorLineNumber - 1] ?? "";
  const omittedRanges: OmittedLineRange[] = [];

  if (anchorLineNumber > 1) {
    omittedRanges.push({ startLine: 1, endLine: anchorLineNumber - 1 });
  }
  if (anchorLineNumber < totalLines) {
    omittedRanges.push({ startLine: anchorLineNumber + 1, endLine: totalLines });
  }
  if (omittedRanges.length === 0) {
    omittedRanges.push({ startLine: 1, endLine: totalLines });
  }

  // Try keeping leading/trailing range markers around a truncated anchor line if budget allows.
  const leadingMarker =
    anchorLineNumber > 1
      ? `${formatOmissionMarkerLine(1, anchorLineNumber - 1, gutterWidth)}\n`
      : "";
  const trailingMarker =
    anchorLineNumber < totalLines
      ? `\n${formatOmissionMarkerLine(anchorLineNumber + 1, totalLines, gutterWidth)}`
      : "";
  const inlineSuffix = ` ... ${COMPACT_OMISSION_MARKER}`;
  const fullDecoratedOverhead =
    leadingMarker.length + trailingMarker.length + inlineSuffix.length;

  if (budget > fullDecoratedOverhead + gutterWidth + 6) {
    const sliceLen = budget - fullDecoratedOverhead;
    const truncatedAnchor = `${anchorText.slice(0, sliceLen)}${inlineSuffix}`;
    return {
      context: `${leadingMarker}${truncatedAnchor}${trailingMarker}`,
      mode: "budget-clamped",
      totalLines,
      includedLines: 1,
      truncated: true,
      omittedRanges,
    };
  }

  // Otherwise try a compact single-line omission marker if it fits.
  const fullFileOmission = formatOmissionMarkerLine(1, totalLines, gutterWidth);
  if (budget > inlineSuffix.length + gutterWidth + 4) {
    // The anchor line is always a partial view here (other lines are omitted, or the single
    // line itself exceeds the budget), so truncation must stay explicit even if it fits.
    const clampedLine = clampPartialExcerptWithOmissionMarker(
      anchorText,
      budget,
      inlineSuffix,
    );
    return {
      context: clampedLine,
      mode: "budget-clamped",
      totalLines,
      includedLines: 1,
      truncated: true,
      omittedRanges,
    };
  }

  if (fullFileOmission.length <= budget) {
    return {
      context: fullFileOmission,
      mode: "budget-clamped",
      totalLines,
      includedLines: 0,
      truncated: true,
      omittedRanges: [{ startLine: 1, endLine: totalLines }],
    };
  }

  const tiny =
    anchorText.length > 0
      ? clampPartialExcerptWithOmissionMarker(
          anchorText,
          budget,
          ` ${COMPACT_OMISSION_MARKER}`,
        )
      : clampWithOmissionMarker(
          COMPACT_OMISSION_MARKER,
          budget,
          ` ${COMPACT_OMISSION_MARKER}`,
        ).value;
  return {
    context: tiny,
    mode: "budget-clamped",
    totalLines,
    includedLines: 0,
    truncated: true,
    omittedRanges: [{ startLine: 1, endLine: totalLines }],
  };
}

function buildFallbackHeadTailContext(
  formattedLines: readonly string[],
  gutterWidth: number,
  budget: number,
): SourceContextResult {
  const totalLines = formattedLines.length;
  let headCount = 0;
  let tailCount = 0;
  let headChars = 0;
  let tailChars = 0;

  const computeTotalLength = (nextHead: number, nextHeadChars: number, nextTail: number, nextTailChars: number): number => {
    const omitStart = nextHead + 1;
    const omitEnd = totalLines - nextTail;
    const marker = formatOmissionMarkerLine(omitStart, omitEnd, gutterWidth);
    const segmentCount = nextHead + 1 + nextTail;
    const newlineChars = Math.max(0, segmentCount - 1);
    return nextHeadChars + marker.length + nextTailChars + newlineChars;
  };

  while (headCount + tailCount < totalLines - 1) {
    const preferHead = headCount * 2 <= tailCount * 3;
    const nextHeadLine = formattedLines[headCount];
    const nextTailLine = formattedLines[totalLines - 1 - tailCount];

    if (preferHead) {
      if (
        nextHeadLine !== undefined &&
        computeTotalLength(
          headCount + 1,
          headChars + nextHeadLine.length,
          tailCount,
          tailChars,
        ) <= budget
      ) {
        headChars += nextHeadLine.length;
        headCount += 1;
        continue;
      }
      if (
        nextTailLine !== undefined &&
        computeTotalLength(
          headCount,
          headChars,
          tailCount + 1,
          tailChars + nextTailLine.length,
        ) <= budget
      ) {
        tailChars += nextTailLine.length;
        tailCount += 1;
        continue;
      }
      break;
    } else {
      if (
        nextTailLine !== undefined &&
        computeTotalLength(
          headCount,
          headChars,
          tailCount + 1,
          tailChars + nextTailLine.length,
        ) <= budget
      ) {
        tailChars += nextTailLine.length;
        tailCount += 1;
        continue;
      }
      if (
        nextHeadLine !== undefined &&
        computeTotalLength(
          headCount + 1,
          headChars + nextHeadLine.length,
          tailCount,
          tailChars,
        ) <= budget
      ) {
        headChars += nextHeadLine.length;
        headCount += 1;
        continue;
      }
      break;
    }
  }

  if (headCount === 0 && tailCount === 0) {
    return buildTinyOrSingleLineClampedContext(
      formattedLines,
      1,
      gutterWidth,
      budget,
    );
  }

  const omitStart = headCount + 1;
  const omitEnd = totalLines - tailCount;
  const segments: string[] = [
    ...formattedLines.slice(0, headCount),
    formatOmissionMarkerLine(omitStart, omitEnd, gutterWidth),
    ...(tailCount > 0 ? formattedLines.slice(totalLines - tailCount) : []),
  ];

  return {
    context: segments.join("\n"),
    mode: "fallback",
    totalLines,
    includedLines: headCount + tailCount,
    truncated: true,
    omittedRanges: [{ startLine: omitStart, endLine: omitEnd }],
  };
}

/**
 * Builds bounded, 1-based line-numbered source context without mutating inputs:
 * - Prefers merged line windows around `reliableSourceLines` when provided.
 * - Otherwise emits the complete numbered file if it fits `maxChars`, or a deterministic
 *   head + explicit omission marker + tail representation.
 * - Never exceeds `maxChars`, including tiny or zero budgets and single-line minified files.
 */
export function buildSourceContext(
  code: string,
  options: BuildSourceContextOptions,
): SourceContextResult {
  const budget = Math.max(0, Math.floor(options.maxChars));
  const windowRadius = toSafeNonNegativeInt(
    options.windowRadius,
    DEFAULT_CONTEXT_WINDOW_RADIUS,
  );

  if (code.length === 0) {
    return {
      context: "",
      mode: "full",
      totalLines: 0,
      includedLines: 0,
      truncated: false,
      omittedRanges: [],
    };
  }

  const rawLines = code.split(/\r?\n/);
  const totalLines = rawLines.length;

  if (budget === 0) {
    return {
      context: "",
      mode: "budget-clamped",
      totalLines,
      includedLines: 0,
      truncated: true,
      omittedRanges: [{ startLine: 1, endLine: totalLines }],
    };
  }

  const gutterWidth = String(totalLines).length;
  const formattedLines = rawLines.map((line, index) =>
    formatNumberedLine(index + 1, line, gutterWidth),
  );

  const validTargets = Array.from(
    new Set(
      (options.reliableSourceLines ?? []).filter(
        (lineNum): lineNum is number =>
          typeof lineNum === "number" &&
          Number.isSafeInteger(lineNum) &&
          lineNum >= 1 &&
          lineNum <= totalLines,
      ),
    ),
  ).sort((a, b) => a - b);

  if (validTargets.length > 0) {
    for (let radius = windowRadius; radius >= 0; radius -= 1) {
      const rawWindows: LineWindow[] = validTargets.map((target) => ({
        startLine: Math.max(1, target - radius),
        endLine: Math.min(totalLines, target + radius),
      }));
      const merged = mergeLineWindows(rawWindows);
      const rendered = renderMergedWindows(formattedLines, merged, gutterWidth);

      if (rendered.text.length <= budget) {
        return {
          context: rendered.text,
          mode: "windowed",
          totalLines,
          includedLines: rendered.includedLines,
          truncated: rendered.omittedRanges.length > 0,
          omittedRanges: rendered.omittedRanges,
        };
      }
    }

    // Even radius 0 for all target lines exceeded budget: greedily include prioritized target lines.
    const subsetWindows: LineWindow[] = [];
    let bestRendered: {
      readonly text: string;
      readonly includedLines: number;
      readonly omittedRanges: readonly OmittedLineRange[];
    } | null = null;

    for (const target of validTargets) {
      const candidateMerged = mergeLineWindows([
        ...subsetWindows,
        { startLine: target, endLine: target },
      ]);
      const candidateRendered = renderMergedWindows(
        formattedLines,
        candidateMerged,
        gutterWidth,
      );
      if (candidateRendered.text.length <= budget) {
        subsetWindows.push({ startLine: target, endLine: target });
        bestRendered = candidateRendered;
      }
    }

    if (bestRendered !== null) {
      return {
        context: bestRendered.text,
        mode: "windowed",
        totalLines,
        includedLines: bestRendered.includedLines,
        truncated: bestRendered.omittedRanges.length > 0,
        omittedRanges: bestRendered.omittedRanges,
      };
    }

    return buildTinyOrSingleLineClampedContext(
      formattedLines,
      validTargets[0] ?? 1,
      gutterWidth,
      budget,
    );
  }

  const fullLength =
    formattedLines.reduce((sum, line) => sum + line.length, 0) +
    Math.max(0, totalLines - 1);

  if (fullLength <= budget) {
    return {
      context: formattedLines.join("\n"),
      mode: "full",
      totalLines,
      includedLines: totalLines,
      truncated: false,
      omittedRanges: [],
    };
  }

  return buildFallbackHeadTailContext(formattedLines, gutterWidth, budget);
}

/**
 * End-to-end pure context builder combining normalized/deduplicated console errors,
 * conservative `about:srcdoc` line extraction, and line-numbered source context
 * strictly bounded within `maxChars` (`DEFAULT_REPAIR_CONTEXT_CHAR_BUDGET` by default).
 */
export function buildArtifactRepairContext(
  input: BuildArtifactRepairContextInput,
): ArtifactRepairContextResult {
  const charBudget = toSafeNonNegativeInt(
    input.maxChars,
    DEFAULT_REPAIR_CONTEXT_CHAR_BUDGET,
  );
  const totalSourceLines =
    input.code.length === 0 ? 0 : input.code.split(/\r?\n/).length;

  const offsetKnown = isVerifiedIframeOffset(input.iframeLineOffset);
  const iframeOffsetStatus: IframeOffsetStatus = offsetKnown ? "known" : "unknown";

  const lineReferences = extractSrcDocLineReferences(input.errors, {
    iframeLineOffset: offsetKnown ? input.iframeLineOffset : null,
    totalSourceLines,
  });

  const reliableSet = new Set<number>();
  for (const ref of lineReferences) {
    if (ref.isReliableSourceLine && ref.mappedSourceLine !== null) {
      reliableSet.add(ref.mappedSourceLine);
    }
  }
  for (const explicitLine of input.reliableSourceLines ?? []) {
    if (
      typeof explicitLine === "number" &&
      Number.isSafeInteger(explicitLine) &&
      explicitLine >= 1 &&
      explicitLine <= totalSourceLines
    ) {
      reliableSet.add(explicitLine);
    }
  }
  const reliableSourceLines = Array.from(reliableSet).sort((a, b) => a - b);

  if (charBudget === 0) {
    const emptyErrors = normalizeConsoleErrors(input.errors, {
      maxErrors: 0,
      maxSingleErrorChars: input.maxSingleErrorChars,
      maxTotalChars: 0,
    });
    const emptySource = buildSourceContext(input.code, {
      maxChars: 0,
      reliableSourceLines,
      windowRadius: input.windowRadius,
    });
    return {
      formattedContext: "",
      charBudget: 0,
      normalizedErrors: emptyErrors,
      lineReferences,
      reliableSourceLines,
      iframeOffsetStatus,
      sourceContext: emptySource,
    };
  }

  const errorsHeader = "Console Errors:\n";
  const sourceHeader = "\n\nArtifact Source:\n";
  const sectionOverhead = errorsHeader.length + sourceHeader.length;

  if (charBudget <= sectionOverhead + 24) {
    let compactErrors = normalizeConsoleErrors(input.errors, {
      maxErrors: input.maxErrors,
      maxSingleErrorChars: input.maxSingleErrorChars,
      maxTotalChars: Math.max(1, Math.floor(charBudget / 2)),
    });
    // Reserve the newline separator between errors and source so the source budget is exact.
    const separatorCost = compactErrors.totalChars > 0 ? 1 : 0;
    const compactSourceBudget = Math.max(
      0,
      charBudget - compactErrors.totalChars - separatorCost,
    );
    let compactSource = buildSourceContext(input.code, {
      maxChars: compactSourceBudget,
      reliableSourceLines,
      windowRadius: input.windowRadius,
    });

    // A truncated excerpt is only allowed when the budget can hold a complete omission marker.
    // Otherwise omit the excerpt entirely and give the freed budget back to console errors.
    if (
      compactSource.truncated &&
      compactSourceBudget < COMPACT_OMISSION_MARKER.length
    ) {
      compactSource = {
        context: "",
        mode: "budget-clamped",
        totalLines: compactSource.totalLines,
        includedLines: 0,
        truncated: true,
        omittedRanges: [{ startLine: 1, endLine: compactSource.totalLines }],
      };
      compactErrors = normalizeConsoleErrors(input.errors, {
        maxErrors: input.maxErrors,
        maxSingleErrorChars: input.maxSingleErrorChars,
        maxTotalChars: charBudget,
      });
    }

    const combinedRaw =
      compactErrors.formattedErrors.length > 0 &&
      compactSource.context.length > 0
        ? `${compactErrors.formattedErrors}\n${compactSource.context}`
        : `${compactErrors.formattedErrors}${compactSource.context}`;
    let clampedValue: string;
    if (combinedRaw.length === 0) {
      // Nothing usable to show: emit only a complete marker, never a partial one.
      clampedValue =
        charBudget >= COMPACT_OMISSION_MARKER.length
          ? COMPACT_OMISSION_MARKER
          : "";
    } else if (combinedRaw.length <= charBudget) {
      clampedValue = combinedRaw;
    } else {
      // Defensive final clamp; allocation above should already keep the text within budget.
      clampedValue = clampWithOmissionMarker(
        combinedRaw,
        charBudget,
        ` ${COMPACT_OMISSION_MARKER}`,
      ).value;
    }
    const clamped = { value: clampedValue };

    return {
      formattedContext: clamped.value,
      charBudget,
      normalizedErrors: compactErrors,
      lineReferences,
      reliableSourceLines,
      iframeOffsetStatus,
      sourceContext: compactSource,
    };
  }

  const availableContentBudget = charBudget - sectionOverhead;
  const requestedErrorCap = toSafeNonNegativeInt(
    input.maxTotalErrorChars,
    DEFAULT_MAX_TOTAL_ERROR_CHARS,
  );
  const minReservedForSource = Math.max(
    16,
    Math.floor(availableContentBudget * 0.55),
  );
  const maxAllowedForErrors = Math.max(
    8,
    availableContentBudget - minReservedForSource,
  );
  const effectiveErrorBudget = Math.min(requestedErrorCap, maxAllowedForErrors);

  const normalizedErrors = normalizeConsoleErrors(input.errors, {
    maxErrors: input.maxErrors,
    maxSingleErrorChars: input.maxSingleErrorChars,
    maxTotalChars: effectiveErrorBudget,
  });

  const renderedErrors =
    normalizedErrors.formattedErrors.length > 0
      ? normalizedErrors.formattedErrors
      : "(none)";

  const remainingSourceBudget = Math.max(
    0,
    availableContentBudget - renderedErrors.length,
  );

  const sourceContext = buildSourceContext(input.code, {
    maxChars: remainingSourceBudget,
    reliableSourceLines,
    windowRadius: input.windowRadius,
  });

  const assembled = `${errorsHeader}${renderedErrors}${sourceHeader}${sourceContext.context}`;
  const finalClamped = clampWithOmissionMarker(
    assembled,
    charBudget,
    ` ${COMPACT_OMISSION_MARKER}`,
  );

  return {
    formattedContext: finalClamped.value,
    charBudget,
    normalizedErrors,
    lineReferences,
    reliableSourceLines,
    iframeOffsetStatus,
    sourceContext,
  };
}
