import { describe, expect, it } from "vitest";

import {
  buildArtifactRepairContext,
  buildSourceContext,
  clampWithOmissionMarker,
  COMPACT_OMISSION_MARKER,
  ERROR_TRUNCATION_SUFFIX,
  extractSrcDocLineReferences,
  normalizeConsoleErrors,
} from "@/lib/artifacts/repair-context";

function buildMultiLineHtml(lineCount: number): string {
  const lines: string[] = ["<!DOCTYPE html>", "<html>", "<body>"];
  for (let i = 4; i <= lineCount - 2; i += 1) {
    lines.push(`  <div id="row-${i}">Row content number ${i}</div>`);
  }
  lines.push("</body>");
  lines.push("</html>");
  return lines.join("\n");
}

describe("repair-context: error normalization & deduplication", () => {
  it("normalizes whitespace/control characters and deduplicates while preserving first-seen order", () => {
    const result = normalizeConsoleErrors([
      "  ReferenceError:   foo is not defined \r\n\r\n   at init (about:srcdoc:72:9)  ",
      "TypeError:\tCannot read\u0000 properties of null",
      "ReferenceError: foo is not defined\nat init (about:srcdoc:72:9)",
      "SyntaxError: Unexpected token '}'",
      "TypeError: Cannot read properties of null",
    ]);

    expect(result.errors).toEqual([
      "ReferenceError: foo is not defined\nat init (about:srcdoc:72:9)",
      "TypeError: Cannot read properties of null",
      "SyntaxError: Unexpected token '}'",
    ]);
    expect(result.deduplicatedCount).toBe(2);
    expect(result.droppedEmptyCount).toBe(0);
    expect(result.totalChars).toBe(result.formattedErrors.length);
  });

  it("safely ignores empty, control-only, and malformed non-string error values", () => {
    const malformedInputs: readonly unknown[] = [
      "",
      "   \n\t\r\n  ",
      "\u0000\u0007\u001F",
      null,
      undefined,
      42,
      { message: "object" },
      "Valid error message",
    ];

    const result = normalizeConsoleErrors(malformedInputs);
    expect(result.errors).toEqual(["Valid error message"]);
    expect(result.droppedEmptyCount).toBe(7);
  });

  it("truncates very long error strings deterministically and deduplicates identical truncated prefixes", () => {
    const hugePrefix = "RangeError: Maximum call stack size exceeded ".repeat(30);
    const result = normalizeConsoleErrors(
      [`${hugePrefix}frame-A`, `${hugePrefix}frame-B`],
      { maxSingleErrorChars: 120, maxTotalChars: 500 },
    );

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.length).toBeLessThanOrEqual(120);
    expect(result.errors[0]!.endsWith(ERROR_TRUNCATION_SUFFIX)).toBe(true);
    expect(result.truncatedEntryCount).toBe(1);
    expect(result.deduplicatedCount).toBe(1);
  });

  it("enforces maxErrors and maxTotalChars bounds strictly", () => {
    const manyErrors = Array.from(
      { length: 25 },
      (_, idx) => `Uncaught Error #${idx + 1}: failure in widget handler`,
    );

    const countBounded = normalizeConsoleErrors(manyErrors, {
      maxErrors: 4,
      maxTotalChars: 5_000,
    });
    expect(countBounded.errors).toHaveLength(4);
    expect(countBounded.omittedCount).toBe(21);

    const charBounded = normalizeConsoleErrors(manyErrors, {
      maxErrors: 20,
      maxTotalChars: 130,
    });
    expect(charBounded.formattedErrors.length).toBeLessThanOrEqual(130);
    expect(charBounded.totalChars).toBeLessThanOrEqual(130);
    expect(charBounded.errors.length).toBeGreaterThanOrEqual(1);
    expect(charBounded.omittedCount).toBeGreaterThan(0);
  });
});

describe("repair-context: conservative line-reference extraction & iframe offset handling", () => {
  it("extracts conservative about:srcdoc references and ignores external, zero, negative, or malformed coordinates", () => {
    const refs = extractSrcDocLineReferences([
      "ReferenceError: count is not defined\n    at HTMLButtonElement.onclick (about:srcdoc:74:17)",
      "init@about:srcdoc:81:3",
      "SyntaxError at about:srcdoc:19.",
      "Failed resource at about:srcdoc:0:0",
      "Invalid negative about:srcdoc:-4:2",
      "Invalid float about:srcdoc:12.5:2",
      "Invalid alpha about:srcdoc:12abc:2",
      "Invalid huge about:srcdoc:999999999:1",
      "External script https://cdn.example.com/chart.js:44:12",
      "Query string https://example.com/?from=about:srcdoc:33:5",
      "Dynamic eval at run (about:srcdoc:74:17), <anonymous>:1:1",
    ]);

    expect(refs).toEqual([
      {
        rawLine: 74,
        column: 17,
        mappedSourceLine: null,
        isReliableSourceLine: false,
      },
      {
        rawLine: 81,
        column: 3,
        mappedSourceLine: null,
        isReliableSourceLine: false,
      },
      {
        rawLine: 19,
        column: null,
        mappedSourceLine: null,
        isReliableSourceLine: false,
      },
    ]);
  });

  it("treats iframe offset as unknown by default, preserves raw line numbers, and avoids uncalibrated windowing", () => {
    const code = buildMultiLineHtml(120);
    const result = buildArtifactRepairContext({
      code,
      errors: ["ReferenceError: badVar is not defined at about:srcdoc:75:9"],
      maxChars: 900,
    });

    expect(result.iframeOffsetStatus).toBe("unknown");
    expect(result.reliableSourceLines).toEqual([]);
    expect(result.normalizedErrors.formattedErrors).toContain("about:srcdoc:75:9");
    expect(result.sourceContext.mode).toBe("fallback");
    expect(result.sourceContext.context).toContain("omitted");
    // Ensures head lines (where the actual shifted bug could reside) are included rather than skipped.
    expect(result.sourceContext.context).toContain("  1 | <!DOCTYPE html>");
  });

  it("maps reliable line windows when a verified iframeLineOffset or reliableSourceLines are supplied", () => {
    const code = buildMultiLineHtml(100);
    // Suppose verified offset is 53, so srcdoc line 98 maps to source line 45.
    // Bridge-internal frame at srcdoc line 20 (20 - 53 = -33) and out-of-range 300 are ignored.
    const result = buildArtifactRepairContext({
      code,
      errors: [
        "TypeError: btn is null\n  at handler (about:srcdoc:98:11)\n  at bridge (about:srcdoc:20:5)\n  at tail (about:srcdoc:300:1)",
      ],
      iframeLineOffset: 53,
      windowRadius: 3,
      maxChars: 4_000,
    });

    expect(result.iframeOffsetStatus).toBe("known");
    expect(result.reliableSourceLines).toEqual([45]);
    expect(result.sourceContext.mode).toBe("windowed");
    expect(result.sourceContext.truncated).toBe(true);
    expect(result.sourceContext.omittedRanges).toEqual([
      { startLine: 1, endLine: 41 },
      { startLine: 49, endLine: 100 },
    ]);
    expect(result.sourceContext.context).toContain("lines 1-41 omitted");
    expect(result.sourceContext.context).toContain(' 45 |   <div id="row-45">');
    expect(result.sourceContext.context).toContain("lines 49-100 omitted");
  });

  it("merges overlapping or adjacent windows across multiple target lines", () => {
    const code = buildMultiLineHtml(80);
    const windowed = buildSourceContext(code, {
      maxChars: 5_000,
      reliableSourceLines: [20, 24, 65],
      windowRadius: 2,
    });

    expect(windowed.mode).toBe("windowed");
    // [18..22] and [22..26] merge into [18..26]; [63..67] stays separate.
    expect(windowed.omittedRanges).toEqual([
      { startLine: 1, endLine: 17 },
      { startLine: 27, endLine: 62 },
      { startLine: 68, endLine: 80 },
    ]);
    expect(windowed.includedLines).toBe(9 + 5);
  });
});

describe("repair-context: deterministic fallback, omission markers, budgets & immutability", () => {
  it("produces deterministic head+tail fallback context with explicit omission markers", () => {
    const code = buildMultiLineHtml(150);
    const first = buildSourceContext(code, { maxChars: 750 });
    const second = buildSourceContext(code, { maxChars: 750 });

    expect(first).toEqual(second);
    expect(first.mode).toBe("fallback");
    expect(first.truncated).toBe(true);
    expect(first.context.length).toBeLessThanOrEqual(750);
    expect(first.context).toContain("1 | <!DOCTYPE html>");
    expect(first.context).toContain("150 | </html>");
    expect(first.context).toMatch(/\[lines \d+-\d+ omitted \(\d+ lines\)\]/);
  });

  it("handles single-line minified oversized SVG/HTML with explicit omission marker", () => {
    const minifiedSvg = `<svg xmlns="http://www.w3.org/2000/svg">${"<path d='M0 0L10 10'/>".repeat(800)}</svg>`;
    const sourceCtx = buildSourceContext(minifiedSvg, { maxChars: 240 });

    expect(sourceCtx.context.length).toBeLessThanOrEqual(240);
    expect(sourceCtx.truncated).toBe(true);
    expect(sourceCtx.context).toContain(COMPACT_OMISSION_MARKER);
  });

  it("never exceeds character budgets across all sizes including tiny and zero budgets", () => {
    const code = buildMultiLineHtml(90);
    const errors = [
      "Uncaught ReferenceError: renderChart is not defined at about:srcdoc:64:5",
      "TypeError: Cannot read properties of undefined (reading 'width')",
    ];

    const budgets = [0, 1, 2, 3, 4, 7, 11, 12, 13, 20, 35, 59, 60, 100, 250, 800, 3_000];

    for (const budget of budgets) {
      const sourceOnly = buildSourceContext(code, { maxChars: budget });
      expect(
        sourceOnly.context.length,
        `buildSourceContext exceeded budget=${budget}`,
      ).toBeLessThanOrEqual(budget);
      if (budget >= COMPACT_OMISSION_MARKER.length) {
        expect(sourceOnly.context).toContain("omitted");
      }

      const combined = buildArtifactRepairContext({
        code,
        errors,
        maxChars: budget,
      });
      expect(
        combined.formattedContext.length,
        `buildArtifactRepairContext exceeded budget=${budget}`,
      ).toBeLessThanOrEqual(budget);
    }
  });

  it("does not mutate input objects or error arrays", () => {
    const frozenErrors = Object.freeze([
      "  ReferenceError: a is not defined at about:srcdoc:20:3  ",
      "  ReferenceError: a is not defined at about:srcdoc:20:3  ",
      "",
    ]);
    const frozenInput = Object.freeze({
      code: buildMultiLineHtml(40),
      errors: frozenErrors,
      reliableSourceLines: Object.freeze([25, 10]),
      maxChars: 600,
    });

    const snapshotBefore = JSON.stringify(frozenInput);
    const result = buildArtifactRepairContext(frozenInput);
    const snapshotAfter = JSON.stringify(frozenInput);

    expect(snapshotAfter).toBe(snapshotBefore);
    expect(result.reliableSourceLines).toEqual([10, 25]);
  });
});

describe("repair-context: explicit truncation at tiny-budget boundaries", () => {
  const MARKER_LEN = COMPACT_OMISSION_MARKER.length;
  const DEFAULT_PREFERRED_SUFFIX = ` ${COMPACT_OMISSION_MARKER}`;
  const multiLine = buildMultiLineHtml(90);
  const anchorLine = " 1 | <!DOCTYPE html>";

  function expectNoPartialMarker(context: string): void {
    expect(context).not.toContain("omitted");
    expect(context).not.toContain("[...");
  }

  it("clampWithOmissionMarker emits only complete markers around marker-length boundaries", () => {
    const text = "x".repeat(200);

    const belowMarker = clampWithOmissionMarker(text, MARKER_LEN - 1);
    expect(belowMarker.value.length).toBe(MARKER_LEN - 1);
    expect(belowMarker.truncated).toBe(true);
    expectNoPartialMarker(belowMarker.value);

    const atMarker = clampWithOmissionMarker(text, MARKER_LEN);
    expect(atMarker.value).toBe(COMPACT_OMISSION_MARKER);
    expect(atMarker.truncated).toBe(true);

    const aboveMarker = clampWithOmissionMarker(text, MARKER_LEN + 1);
    expect(aboveMarker.value.length).toBeLessThanOrEqual(MARKER_LEN + 1);
    expect(aboveMarker.value).toContain(COMPACT_OMISSION_MARKER);

    const atSuffix = clampWithOmissionMarker(text, DEFAULT_PREFERRED_SUFFIX.length);
    expect(atSuffix.value.length).toBeLessThanOrEqual(DEFAULT_PREFERRED_SUFFIX.length);
    expect(atSuffix.value).toContain(COMPACT_OMISSION_MARKER);

    const aboveSuffix = clampWithOmissionMarker(text, DEFAULT_PREFERRED_SUFFIX.length + 1);
    expect(aboveSuffix.value).toBe(`x${DEFAULT_PREFERRED_SUFFIX}`);

    expect(clampWithOmissionMarker(text, 0)).toEqual({ value: "", truncated: true });
    // Text that fits is returned verbatim and flagged as not truncated.
    expect(clampWithOmissionMarker("short", 5)).toEqual({ value: "short", truncated: false });
  });

  it("returns an empty context for zero budgets while reporting the full omitted range", () => {
    const result = buildSourceContext(multiLine, { maxChars: 0 });
    expect(result.context).toBe("");
    expect(result.truncated).toBe(true);
    expect(result.includedLines).toBe(0);
    expect(result.omittedRanges).toEqual([{ startLine: 1, endLine: 90 }]);
  });

  it("keeps a numbered-line prefix without any partial marker when the compact marker does not fit", () => {
    const result = buildSourceContext(multiLine, { maxChars: MARKER_LEN - 1 });
    expect(result.context.length).toBeLessThanOrEqual(MARKER_LEN - 1);
    expect(result.truncated).toBe(true);
    expect(result.context.startsWith(" 1 |")).toBe(true);
    expectNoPartialMarker(result.context);
  });

  it("emits the complete compact marker exactly at and just above marker length", () => {
    const atMarker = buildSourceContext(multiLine, { maxChars: MARKER_LEN });
    expect(atMarker.context).toBe(COMPACT_OMISSION_MARKER);
    expect(atMarker.truncated).toBe(true);

    const aboveMarker = buildSourceContext(multiLine, { maxChars: MARKER_LEN + 1 });
    expect(aboveMarker.context.length).toBeLessThanOrEqual(MARKER_LEN + 1);
    expect(aboveMarker.context).toContain(COMPACT_OMISSION_MARKER);
  });

  it("never returns a bare numbered anchor line that looks complete when other lines are omitted", () => {
    // Regression: budgets that fit ` 1 | <!DOCTYPE html>` but not the head/tail fallback marker
    // line previously returned the bare anchor line without any omission marker.
    for (const budget of [anchorLine.length, anchorLine.length + 1, 35]) {
      const result = buildSourceContext(multiLine, { maxChars: budget });
      expect(result.context.length, `budget=${budget}`).toBeLessThanOrEqual(budget);
      expect(result.truncated).toBe(true);
      expect(result.context, `budget=${budget}`).not.toBe(anchorLine);
      expect(result.context, `budget=${budget}`).toContain(COMPACT_OMISSION_MARKER);
      expect(result.context.startsWith(" 1 |"), `budget=${budget}`).toBe(true);
    }

    // Short anchor lines that fit with room to spare must still carry the marker.
    const shortLines = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk";
    for (let budget = MARKER_LEN; budget <= 40; budget += 1) {
      const result = buildSourceContext(shortLines, { maxChars: budget });
      expect(result.context.length, `budget=${budget}`).toBeLessThanOrEqual(budget);
      expect(result.truncated).toBe(true);
      expect(result.context, `budget=${budget}`).toContain("omitted");
    }
  });

  it("keeps truncation explicit for reliable-line windows that only fit a clamped anchor", () => {
    for (let budget = 0; budget <= 60; budget += 1) {
      const result = buildSourceContext(multiLine, {
        maxChars: budget,
        reliableSourceLines: [45],
        windowRadius: 2,
      });
      expect(result.context.length, `budget=${budget}`).toBeLessThanOrEqual(budget);
      if (budget >= MARKER_LEN) {
        expect(result.context, `budget=${budget}`).toContain("omitted");
      } else {
        expectNoPartialMarker(result.context);
      }
    }
  });

  it("produces identical tiny-budget contexts for LF and CRLF input", () => {
    const crlf = multiLine.replace(/\n/g, "\r\n");
    for (const budget of [0, MARKER_LEN - 1, MARKER_LEN, MARKER_LEN + 1, 17, 20, 35, 250]) {
      expect(buildSourceContext(crlf, { maxChars: budget }), `budget=${budget}`).toEqual(
        buildSourceContext(multiLine, { maxChars: budget }),
      );
    }
  });

  it("keeps single-line minified sources explicit across tiny budgets", () => {
    const minified = `<svg xmlns="http://www.w3.org/2000/svg">${"<rect width='1'/>".repeat(200)}</svg>`;
    for (let budget = 0; budget <= 60; budget += 1) {
      const result = buildSourceContext(minified, { maxChars: budget });
      expect(result.context.length, `budget=${budget}`).toBeLessThanOrEqual(budget);
      expect(result.truncated).toBe(true);
      if (budget >= MARKER_LEN) {
        expect(result.context, `budget=${budget}`).toContain(COMPACT_OMISSION_MARKER);
      } else {
        expectNoPartialMarker(result.context);
      }
    }
  });

  it("leaves complete source untouched when it fits the budget", () => {
    const small = "<div>\n  <span>ok</span>\n</div>";
    const result = buildSourceContext(small, { maxChars: 1_000 });
    expect(result.mode).toBe("full");
    expect(result.truncated).toBe(false);
    expect(result.context).toBe("1 | <div>\n2 |   <span>ok</span>\n3 | </div>");
    expect(result.context).not.toContain("omitted");
  });
});

describe("repair-context: compact combined-context budget allocation", () => {
  const MARKER_LEN = COMPACT_OMISSION_MARKER.length;
  const code = buildMultiLineHtml(90);
  const shortError = "Err: x";

  function expectNoPartialMarker(text: string): void {
    // Every "omitted" mention must belong to a complete compact marker or a complete range marker.
    const stripped = text
      .split(COMPACT_OMISSION_MARKER)
      .join("")
      .replace(/\[lines \d+-\d+ omitted \(\d+ lines?\)\]/g, "");
    expect(stripped).not.toContain("omitted");
    expect(stripped).not.toContain("[...");
  }

  it("never exceeds the budget for every budget from 0 through 24", () => {
    for (let budget = 0; budget <= 24; budget += 1) {
      const result = buildArtifactRepairContext({
        code,
        errors: [shortError],
        maxChars: budget,
      });
      expect(result.formattedContext.length, `budget=${budget}`).toBeLessThanOrEqual(budget);
      expect(result.charBudget).toBe(budget);
      expectNoPartialMarker(result.formattedContext);
    }
  });

  it("never exposes a truncated source excerpt without a complete marker for budgets 0-24", () => {
    for (let budget = 0; budget <= 24; budget += 1) {
      const result = buildArtifactRepairContext({
        code,
        errors: [shortError],
        maxChars: budget,
      });
      const source = result.sourceContext;
      if (source.truncated && source.context.length > 0) {
        expect(result.formattedContext, `budget=${budget}`).toContain(source.context);
        expect(source.context, `budget=${budget}`).toContain("omitted");
        expect(source.context, `budget=${budget}`).toMatch(/\[\.\.\.omitted\]|\[lines \d+-\d+ omitted/);
      }
      if (budget > 0 && !result.formattedContext.includes(" | ")) {
        // No numbered source line is visible. A marker-only source context (empty, or exactly the
        // complete compact marker) is a valid safe result; any other non-empty excerpt must still
        // terminate with the complete omission marker so it can never look like complete source.
        if (source.context !== "" && source.context !== COMPACT_OMISSION_MARKER) {
          expect(source.context.endsWith(` ${COMPACT_OMISSION_MARKER}`), `budget=${budget}`).toBe(true);
        }
        expect(source.truncated, `budget=${budget}`).toBe(true);
        expect(source.includedLines, `budget=${budget}`).toBe(0);
        expect(source.omittedRanges, `budget=${budget}`).toEqual([{ startLine: 1, endLine: 90 }]);
      }
    }
  });

  it("omits the source excerpt when the remaining source budget cannot hold the marker", () => {
    // errors take floor(budget/2) first; remaining source budget < 12 forces source omission.
    for (let budget = 1; budget <= 18; budget += 1) {
      const result = buildArtifactRepairContext({
        code,
        errors: [shortError],
        maxChars: budget,
      });
      expect(result.sourceContext.truncated, `budget=${budget}`).toBe(true);
      expect(result.sourceContext.context, `budget=${budget}`).toBe("");
      expect(result.sourceContext.includedLines).toBe(0);
      expect(result.sourceContext.omittedRanges).toEqual([{ startLine: 1, endLine: 90 }]);
      expect(result.formattedContext, `budget=${budget}`).not.toContain(" | ");
    }
  });

  it("retains useful console errors whenever the error text fits the budget", () => {
    for (let budget = shortError.length; budget <= 24; budget += 1) {
      const result = buildArtifactRepairContext({
        code,
        errors: [shortError],
        maxChars: budget,
      });
      expect(result.formattedContext, `budget=${budget}`).toContain(shortError);
      expect(result.formattedContext.length).toBeLessThanOrEqual(budget);
    }
  });

  it("handles boundaries around the 12-character omission marker without partial markers", () => {
    for (const budget of [MARKER_LEN - 1, MARKER_LEN, MARKER_LEN + 1]) {
      const noErrors = buildArtifactRepairContext({ code, errors: [], maxChars: budget });
      expect(noErrors.formattedContext.length, `budget=${budget}`).toBeLessThanOrEqual(budget);
      expectNoPartialMarker(noErrors.formattedContext);
      if (budget >= MARKER_LEN) {
        expect(noErrors.formattedContext).toContain(COMPACT_OMISSION_MARKER);
      }
    }
    const below = buildArtifactRepairContext({ code, errors: [], maxChars: MARKER_LEN - 1 });
    expect(below.formattedContext).toBe("");
    const at = buildArtifactRepairContext({ code, errors: [], maxChars: MARKER_LEN });
    expect(at.formattedContext).toBe(COMPACT_OMISSION_MARKER);
  });

  it("keeps a source excerpt with a complete marker when the source budget allows it", () => {
    const result = buildArtifactRepairContext({
      code,
      errors: [],
      maxChars: 40,
    });
    expect(result.formattedContext.length).toBeLessThanOrEqual(40);
    expect(result.sourceContext.context.length).toBeGreaterThan(0);
    expect(result.formattedContext).toContain(result.sourceContext.context);
    expect(result.formattedContext).toContain("omitted");
    expectNoPartialMarker(result.formattedContext);
  });

  it("stays within budget across the compact range with reliable lines and iframe offsets", () => {
    for (let budget = 0; budget <= 60; budget += 1) {
      const viaOffset = buildArtifactRepairContext({
        code,
        errors: ["TypeError: btn is null at about:srcdoc:98:11"],
        iframeLineOffset: 53,
        windowRadius: 2,
        maxChars: budget,
      });
      expect(viaOffset.formattedContext.length, `offset budget=${budget}`).toBeLessThanOrEqual(budget);
      expect(viaOffset.reliableSourceLines).toEqual([45]);
      expect(viaOffset.iframeOffsetStatus).toBe("known");
      expectNoPartialMarker(viaOffset.formattedContext);

      const viaExplicit = buildArtifactRepairContext({
        code,
        errors: ["TypeError: btn is null"],
        reliableSourceLines: [45, 12],
        maxChars: budget,
      });
      expect(viaExplicit.formattedContext.length, `explicit budget=${budget}`).toBeLessThanOrEqual(budget);
      expect(viaExplicit.reliableSourceLines).toEqual([12, 45]);
      expectNoPartialMarker(viaExplicit.formattedContext);
    }
  });

  it("leaves normal budgets unchanged", () => {
    const result = buildArtifactRepairContext({
      code: buildMultiLineHtml(10),
      errors: [shortError],
      maxChars: 4_000,
    });
    expect(result.sourceContext.mode).toBe("full");
    expect(result.sourceContext.truncated).toBe(false);
    expect(result.formattedContext).toBe(
      `Console Errors:\n${shortError}\n\nArtifact Source:\n${result.sourceContext.context}`,
    );
  });
});
