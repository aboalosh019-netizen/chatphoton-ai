import { describe, expect, it } from "vitest";

import {
  applyArtifactRepairPatches,
  applyParsedSearchReplaceBlocks,
  parseSearchReplaceBlocks,
} from "@/lib/artifacts/repair-patch";

describe("repair-patch: valid single, multiple, LF, and CRLF patches", () => {
  it("applies a single valid SEARCH/REPLACE patch accurately", () => {
    const original = [
      "<!DOCTYPE html>",
      "<html>",
      "<body>",
      '  <button id="run">Click</button>',
      "  <script>",
      '    document.getElementById("missing").addEventListener("click", () => {});',
      "  </script>",
      "</body>",
      "</html>",
    ].join("\n");

    const patch = [
      "<<<<<<< SEARCH",
      '    document.getElementById("missing").addEventListener("click", () => {});',
      "=======",
      '    document.getElementById("run").addEventListener("click", () => {});',
      ">>>>>>> REPLACE",
    ].join("\n");

    const result = applyArtifactRepairPatches(original, patch);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.appliedCount).toBe(1);
      expect(result.lineEnding).toBe("\n");
      expect(result.code).toContain('document.getElementById("run")');
      expect(result.code).not.toContain('document.getElementById("missing")');
    }
  });

  it("supports empty REPLACE sections for targeted deletion and fenced patch responses", () => {
    const original = "<svg>\n  <script>brokenCall();</script>\n  <rect width=\"10\" height=\"10\" />\n</svg>";
    const fencedPatch = [
      "```diff",
      "<<<<<<< SEARCH",
      "  <script>brokenCall();</script>\n",
      "=======",
      ">>>>>>> REPLACE",
      "```",
    ].join("\n");

    const result = applyArtifactRepairPatches(original, fencedPatch);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.code).toBe("<svg>\n  <rect width=\"10\" height=\"10\" />\n</svg>");
    }
  });

  it("applies multiple non-overlapping patches including adjacent blocks", () => {
    const original = [
      "<svg viewBox=\"0 0 100 100\">",
      "  <circle cx=\"50\" cy=\"50\" r=\"bad\" />",
      "  <rect x=\"10\" y=\"10\" width=\"-5\" height=\"20\" />",
      "</svg>",
    ].join("\n");

    const patch = [
      "<<<<<<< SEARCH",
      "  <circle cx=\"50\" cy=\"50\" r=\"bad\" />",
      "=======",
      "  <circle cx=\"50\" cy=\"50\" r=\"40\" />",
      ">>>>>>> REPLACE",
      "",
      "<<<<<<< SEARCH",
      "  <rect x=\"10\" y=\"10\" width=\"-5\" height=\"20\" />",
      "=======",
      "  <rect x=\"10\" y=\"10\" width=\"30\" height=\"20\" />",
      ">>>>>>> REPLACE",
    ].join("\n");

    const result = applyArtifactRepairPatches(original, patch);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.appliedCount).toBe(2);
      expect(result.code).toBe(
        [
          "<svg viewBox=\"0 0 100 100\">",
          "  <circle cx=\"50\" cy=\"50\" r=\"40\" />",
          "  <rect x=\"10\" y=\"10\" width=\"30\" height=\"20\" />",
          "</svg>",
        ].join("\n"),
      );
    }
  });

  it("preserves LF and CRLF line endings across CRLF/LF patch combinations", () => {
    const crlfSource = [
      "<div>",
      "  <span>old-1</span>",
      "  <span>old-2</span>",
      "</div>",
    ].join("\r\n");

    // Multi-line LF patch applied to CRLF source preserves CRLF throughout output.
    const lfPatchForCrlf = [
      "<<<<<<< SEARCH",
      "  <span>old-1</span>",
      "  <span>old-2</span>",
      "=======",
      "  <span>new-1</span>",
      "  <span>new-2</span>",
      "  <span>new-3</span>",
      ">>>>>>> REPLACE",
    ].join("\n");

    const crlfResult = applyArtifactRepairPatches(crlfSource, lfPatchForCrlf);
    expect(crlfResult.ok).toBe(true);
    if (crlfResult.ok) {
      expect(crlfResult.lineEnding).toBe("\r\n");
      expect(crlfResult.code).toBe(
        [
          "<div>",
          "  <span>new-1</span>",
          "  <span>new-2</span>",
          "  <span>new-3</span>",
          "</div>",
        ].join("\r\n"),
      );
      // Every `\n` must be preceded by `\r`.
      expect(crlfResult.code.replace(/\r\n/g, "")).not.toContain("\n");
    }

    // CRLF patch applied to LF source preserves pure LF throughout output.
    const lfSource = crlfSource.replace(/\r\n/g, "\n");
    const crlfPatchForLf = lfPatchForCrlf.replace(/\n/g, "\r\n");
    const lfResult = applyArtifactRepairPatches(lfSource, crlfPatchForLf);

    expect(lfResult.ok).toBe(true);
    if (lfResult.ok) {
      expect(lfResult.lineEnding).toBe("\n");
      expect(lfResult.code).not.toContain("\r");
    }
  });
});

describe("repair-patch: strict matching, rejection rules, atomicity & determinism", () => {
  it("enforces exact unique matching without fuzzy whitespace normalization", () => {
    // Matching is exact substring matching (`String.indexOf`), not whole-line matching.
    // Every SEARCH below is genuinely absent as an exact substring of `original`, and would
    // only match if whitespace were trimmed or normalized.
    const original = "<div>\n    <span>indented-4</span>\n</div>";
    const absentWhitespaceVariants = [
      "      <span>indented-4</span>", // 6 leading spaces (original has 4)
      "\t<span>indented-4</span>", // tab instead of spaces
      "    <span> indented-4</span>", // extra inner space
      "    <span>indented-4</span>  ", // trailing spaces
    ];

    for (const search of absentWhitespaceVariants) {
      expect(original.includes(search), `precondition: ${JSON.stringify(search)}`).toBe(false);
      const patch = [
        "<<<<<<< SEARCH",
        search,
        "=======",
        "  <span>updated</span>",
        ">>>>>>> REPLACE",
      ].join("\n");

      const res = applyArtifactRepairPatches(original, patch);
      expect(res.ok, `Expected SEARCH_NOT_FOUND for ${JSON.stringify(search)}`).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("SEARCH_NOT_FOUND");
      }
    }
  });

  it("replaces a unique exact substring verbatim without whitespace normalization", () => {
    // The 2-space SEARCH is a valid exact substring of the 4-space line, so it matches at the
    // inner offset; the two extra leading spaces from the original are preserved untouched.
    const original = "<div>\n    <span>indented-4</span>\n</div>";
    const substringPatch = [
      "<<<<<<< SEARCH",
      "  <span>indented-4</span>",
      "=======",
      "  <span>updated</span>",
      ">>>>>>> REPLACE",
    ].join("\n");

    const res = applyArtifactRepairPatches(original, substringPatch);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.appliedCount).toBe(1);
      expect(res.code).toBe("<div>\n    <span>updated</span>\n</div>");
    }
  });

  it("rejects missing targets and duplicate/ambiguous targets (including overlapping repeats)", () => {
    const original = "<ul>\n  <li>item</li>\n  <li>item</li>\n</ul>";
    const missingPatch =
      "<<<<<<< SEARCH\n  <li>missing</li>\n=======\n  <li>fixed</li>\n>>>>>>> REPLACE";
    const missingRes = applyArtifactRepairPatches(original, missingPatch);
    expect(missingRes.ok).toBe(false);
    if (!missingRes.ok) {
      expect(missingRes.error.code).toBe("SEARCH_NOT_FOUND");
    }

    const duplicatePatch =
      "<<<<<<< SEARCH\n  <li>item</li>\n=======\n  <li>fixed</li>\n>>>>>>> REPLACE";
    const duplicateRes = applyArtifactRepairPatches(original, duplicatePatch);
    expect(duplicateRes.ok).toBe(false);
    if (!duplicateRes.ok) {
      expect(duplicateRes.error.code).toBe("AMBIGUOUS_SEARCH");
      expect(duplicateRes.error.matchCount).toBe(2);
    }

    // Self-overlapping duplicate ("aba" occurs at index 0 and index 2 in "ababa")
    const selfOverlappingPatch =
      "<<<<<<< SEARCH\naba\n=======\nxyz\n>>>>>>> REPLACE";
    const overlapDupRes = applyArtifactRepairPatches("ababa", selfOverlappingPatch);
    expect(overlapDupRes.ok).toBe(false);
    if (!overlapDupRes.ok) {
      expect(overlapDupRes.error.code).toBe("AMBIGUOUS_SEARCH");
      expect(overlapDupRes.error.matchCount).toBe(2);
    }
  });

  it("rejects malformed, incomplete, nested, duplicate, and full-file fallback responses", () => {
    const original = "<div>alpha</div>\n<div>beta</div>";

    const malformedCases = [
      "<<<<<<< SEARCH\n<div>alpha</div>\n=======\n<div>a</div>", // missing >>>>>>> REPLACE
      "<div>alpha</div>\n=======\n<div>a</div>\n>>>>>>> REPLACE", // missing <<<<<<< SEARCH
      "<<<<<<< SEARCH\n<div>alpha</div>\n>>>>>>> REPLACE", // missing =======
      "<<<<<<< SEARCH\n<div>alpha</div>\n=======\n<div>a</div>\n=======\n<div>b</div>\n>>>>>>> REPLACE", // duplicate =======
      "<<<<<<< SEARCH\n<<<<<<< SEARCH\n<div>alpha</div>\n=======\n<div>a</div>\n>>>>>>> REPLACE", // nested SEARCH
      "<<<<<< SEARCH\n<div>alpha</div>\n=======\n<div>a</div>\n>>>>>>> REPLACE", // 6 '<'
      "<<<<<<< SEARCH\n<div>alpha</div>\n======\n<div>a</div>\n>>>>>>> REPLACE", // 6 '='
      "<<<<<<< SEARCH\n<div>alpha</div>\n=======\n<div>a</div>\n>>>>>> REPLACE", // 6 '>'
      "<<<<<<< SEARCH extra\n<div>alpha</div>\n=======\n<div>a</div>\n>>>>>>> REPLACE", // trailing marker text
      "```diff\n<<<<<<< SEARCH\n<div>alpha</div>\n=======\n<div>a</div>\n>>>>>>> REPLACE", // unclosed fence
      "<<<<<<< SEARCH\n<div>alpha</div>\n=======\n<div>a</div>\n>>>>>>> REPLACE\n<div>stray</div>", // stray trailing code
    ];

    for (const badPatch of malformedCases) {
      const res = applyArtifactRepairPatches(original, badPatch);
      expect(res.ok, `Expected malformed patch to fail:\n${badPatch}`).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("MALFORMED_PATCH");
      }
    }

    // Full-file replacement without markers is unsupported in Phase 1.
    const fullFileFallback = "<!DOCTYPE html>\n<html><body><div>a</div></body></html>";
    const fullFileRes = applyArtifactRepairPatches(original, fullFileFallback);
    expect(fullFileRes.ok).toBe(false);
    if (!fullFileRes.ok) {
      expect(fullFileRes.error.code).toBe("NO_PATCH_BLOCKS");
    }
  });

  it("rejects empty responses and empty/whitespace-only SEARCH blocks", () => {
    for (const emptyResp of ["", "   ", "\n\r\n\t"]) {
      const parsed = parseSearchReplaceBlocks(emptyResp);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error.code).toBe("EMPTY_RESPONSE");
      }
    }

    for (const emptySearch of [
      "<<<<<<< SEARCH\n=======\n<div>new</div>\n>>>>>>> REPLACE",
      "<<<<<<< SEARCH\n\n=======\n<div>new</div>\n>>>>>>> REPLACE",
      "<<<<<<< SEARCH\n   \t  \n=======\n<div>new</div>\n>>>>>>> REPLACE",
    ]) {
      const res = applyArtifactRepairPatches("<div>old</div>", emptySearch);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("EMPTY_SEARCH_BLOCK");
      }
    }
  });

  it("rejects overlapping and conflicting patch blocks", () => {
    const original = ["line 1", "line 2", "line 3", "line 4"].join("\n");
    const overlappingPatch = [
      "<<<<<<< SEARCH",
      "line 1",
      "line 2",
      "line 3",
      "=======",
      "line 1A",
      "line 2A",
      "line 3",
      ">>>>>>> REPLACE",
      "",
      "<<<<<<< SEARCH",
      "line 2",
      "line 3",
      "line 4",
      "=======",
      "line 2",
      "line 3B",
      "line 4B",
      ">>>>>>> REPLACE",
    ].join("\n");

    const res = applyArtifactRepairPatches(original, overlappingPatch);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("OVERLAPPING_PATCHES");
    }
  });

  it("rejects single-block and combined net no-op patches", () => {
    const original = "<div>same</div>";
    const singleNoOp =
      "<<<<<<< SEARCH\n<div>same</div>\n=======\n<div>same</div>\n>>>>>>> REPLACE";

    const res1 = applyArtifactRepairPatches(original, singleNoOp);
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe("NO_OP_PATCH");
    }

    // Adjacent spans "ab" -> "a" and "c" -> "bc" recombine to original "abc".
    const netNoOp = applyParsedSearchReplaceBlocks("abc", [
      { blockIndex: 0, search: "ab", replace: "a", startLine: 1, endLine: 5 },
      { blockIndex: 1, search: "c", replace: "bc", startLine: 6, endLine: 10 },
    ]);
    expect(netNoOp.ok).toBe(false);
    if (!netNoOp.ok) {
      expect(netNoOp.error.code).toBe("NO_OP_PATCH");
    }
  });

  it("fails atomically with no partial result and does not mutate caller inputs", () => {
    const original = "const a = 1;\nconst b = 2;\nconst c = 3;";
    const patchWithSecondFailure = [
      "<<<<<<< SEARCH",
      "const a = 1;",
      "=======",
      "const a = 10;",
      ">>>>>>> REPLACE",
      "",
      "<<<<<<< SEARCH",
      "const missing = 99;",
      "=======",
      "const missing = 100;",
      ">>>>>>> REPLACE",
    ].join("\n");

    const res = applyArtifactRepairPatches(original, patchWithSecondFailure);
    expect(res.ok).toBe(false);
    expect("code" in res).toBe(false);

    const frozenBlocks = Object.freeze([
      Object.freeze({
        blockIndex: 1,
        search: "const c = 3;",
        replace: "const c = 30;",
        startLine: 7,
        endLine: 11,
      }),
      Object.freeze({
        blockIndex: 0,
        search: "const a = 1;",
        replace: "const a = 10;",
        startLine: 1,
        endLine: 5,
      }),
    ]);
    const beforeSnapshot = JSON.stringify(frozenBlocks);
    const applied = applyParsedSearchReplaceBlocks(original, frozenBlocks);
    expect(JSON.stringify(frozenBlocks)).toBe(beforeSnapshot);
    expect(applied.ok).toBe(true);
  });

  it("applies patches deterministically regardless of block order and resolves against original source", () => {
    const original = "header();\nbody();\nfooter();";

    const topFirst = [
      "<<<<<<< SEARCH\nheader();\n=======\ninitHeader();\n>>>>>>> REPLACE",
      "<<<<<<< SEARCH\nfooter();\n=======\ninitFooter();\n>>>>>>> REPLACE",
    ].join("\n\n");

    const bottomFirst = [
      "<<<<<<< SEARCH\nfooter();\n=======\ninitFooter();\n>>>>>>> REPLACE",
      "<<<<<<< SEARCH\nheader();\n=======\ninitHeader();\n>>>>>>> REPLACE",
    ].join("\n\n");

    const resTopFirst = applyArtifactRepairPatches(original, topFirst);
    const resBottomFirst = applyArtifactRepairPatches(original, bottomFirst);

    expect(resTopFirst.ok).toBe(true);
    expect(resBottomFirst.ok).toBe(true);
    if (resTopFirst.ok && resBottomFirst.ok) {
      expect(resTopFirst.code).toBe("initHeader();\nbody();\ninitFooter();");
      expect(resBottomFirst.code).toBe(resTopFirst.code);
    }

    // Block 1 introduces `targetToken()` in its replacement, while `targetToken()` only existed once
    // in `original`. Resolving against `original` beforehand prevents false ambiguity or cascade edits.
    const cascadeSource = "stepOne();\ntargetToken();";
    const cascadePatch = [
      "<<<<<<< SEARCH\nstepOne();\n=======\ntargetToken();\n>>>>>>> REPLACE",
      "<<<<<<< SEARCH\ntargetToken();\n=======\nstepTwo();\n>>>>>>> REPLACE",
    ].join("\n\n");

    const cascadeRes = applyArtifactRepairPatches(cascadeSource, cascadePatch);
    expect(cascadeRes.ok).toBe(true);
    if (cascadeRes.ok) {
      expect(cascadeRes.code).toBe("targetToken();\nstepTwo();");
    }
  });
});
