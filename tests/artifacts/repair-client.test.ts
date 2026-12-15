import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  buildArtifactKey,
  computeRepairDiffPreview,
  createArtifactRepairAttemptIdentity,
  isProposalApplicable,
  normalizeRepairLanguage,
  requestArtifactRepair,
} from "@/lib/artifacts/repair-client";
import {
  ARTIFACT_REPAIR_ATTEMPT_TOKEN_REGEX,
  ARTIFACT_REPAIR_IDEMPOTENCY_KEY_REGEX,
  MIN_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS,
  MIN_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS,
} from "@/lib/validation/artifact-repair";

describe("Client Artifact Repair Workflow (repair-client)", () => {
  it("calls POST /api/artifacts/repair and never calls /api/chat", async () => {
    const calledUrls: string[] = [];
    const fetchMock: typeof fetch = vi.fn(async (input) => {
      calledUrls.push(String(input));
      return new Response(
        JSON.stringify({
          ok: true,
          repairedCode: "<script>const x = 42;</script>",
          appliedCount: 1,
          lineEnding: "\n",
          model: "gemini-3.5-flash-lite",
          contextTruncated: false,
          omittedRanges: [],
          normalizedErrorCount: 1,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const originalCode = "<script>const x = missingVar;</script>";
    const result = await requestArtifactRepair({
      artifactKey: "msg-1:html",
      model: "gemini-3.5-flash-lite",
      language: "html",
      code: originalCode,
      errors: ["ReferenceError: missingVar is not defined"],
      locale: "en",
      fetchImpl: fetchMock,
      networkErrorFallback: "Network error",
    });

    expect(calledUrls).toEqual(["/api/artifacts/repair"]);
    expect(calledUrls).not.toContain("/api/chat");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.proposal.baseCode).toBe(originalCode);
      expect(result.proposal.repairedCode).toBe("<script>const x = 42;</script>");
      expect(result.proposal.appliedCount).toBe(1);
    }
  });

  it("preserves original source on API/network failure and flags retryability accurately", async () => {
    const failPatchFetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: "PATCH_APPLICATION_FAILED",
          message: "Patch could not be applied.",
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );

    const patchFail = await requestArtifactRepair({
      artifactKey: "msg-1:html",
      model: "gemini-3.5-flash-lite",
      language: "html",
      code: "<div>broken</div>",
      errors: ["Error"],
      locale: "en",
      fetchImpl: failPatchFetch,
      networkErrorFallback: "Network error",
    });
    expect(patchFail.ok).toBe(false);
    if (!patchFail.ok) {
      expect(patchFail.errorCode).toBe("PATCH_APPLICATION_FAILED");
      expect(patchFail.canRetry).toBe(true);
    }

    const proRequiredFetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: "PRO_REQUIRED",
          message: "Pro plan required.",
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
    );

    const proDenied = await requestArtifactRepair({
      artifactKey: "msg-1:html",
      model: "venice-uncensored-1-2",
      language: "html",
      code: "<div>broken</div>",
      errors: ["Error"],
      locale: "en",
      fetchImpl: proRequiredFetch,
      networkErrorFallback: "Network error",
    });
    expect(proDenied.ok).toBe(false);
    if (!proDenied.ok) {
      expect(proDenied.errorCode).toBe("PRO_REQUIRED");
      expect(proDenied.canRetry).toBe(false);
    }
  });

  it("handles cancellation cleanly via AbortController", async () => {
    const controller = new AbortController();
    const abortingFetch: typeof fetch = vi.fn(async (_input, init) => {
      if (init?.signal?.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      throw new Error("Should have aborted");
    });

    controller.abort();
    const res = await requestArtifactRepair({
      artifactKey: "msg-1:html",
      model: "gemini-3.5-flash-lite",
      language: "html",
      code: "<div>test</div>",
      errors: ["Error"],
      locale: "en",
      signal: controller.signal,
      fetchImpl: abortingFetch,
      networkErrorFallback: "Network error",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.aborted).toBe(true);
    }
  });

  it("rejects stale proposals when the user edits code or switches artifacts", () => {
    const proposal = {
      artifactKey: buildArtifactKey({ messageId: "msg-1", language: "html" }),
      baseCode: "<div>old</div>",
      repairedCode: "<div>fixed</div>",
      appliedCount: 1,
      model: "gemini-3.5-flash-lite",
      contextTruncated: false,
    };

    expect(
      isProposalApplicable(proposal, "msg-1:html", "<div>old</div>"),
    ).toBe(true);
    expect(
      isProposalApplicable(proposal, "msg-1:html", "<div>newer user edit</div>"),
    ).toBe(false);
    expect(
      isProposalApplicable(proposal, "msg-2:html", "<div>old</div>"),
    ).toBe(false);
  });

  it("computes accurate line diff previews and normalizes supported languages", () => {
    expect(normalizeRepairLanguage("HTML")).toBe("html");
    expect(normalizeRepairLanguage("svg")).toBe("svg");
    expect(normalizeRepairLanguage("javascript")).toBeNull();

    const diff = computeRepairDiffPreview(
      "line1\nconst x = bad;\nline3",
      "line1\nconst x = good;\nline3",
    );
    expect(diff.removedCount).toBe(1);
    expect(diff.addedCount).toBe(1);
    expect(diff.lines).toEqual([
      { kind: "context", text: "line1" },
      { kind: "removed", text: "const x = bad;" },
      { kind: "added", text: "const x = good;" },
      { kind: "context", text: "line3" },
    ]);
  });

  it("verifies workspace hook does not route fixArtifactWithAI through sendMessage and mobile panel stays open", () => {
    const hookSource = readFileSync(
      resolve(process.cwd(), "src/hooks/use-nexa-workspace.tsx"),
      "utf8",
    );
    const fixStart = hookSource.indexOf("const fixArtifactWithAI = useCallback(");
    const fixEnd = hookSource.indexOf("const regenerateLastResponse = useCallback(");
    expect(fixStart).toBeGreaterThan(-1);
    expect(fixEnd).toBeGreaterThan(fixStart);
    const fixBlock = hookSource.slice(fixStart, fixEnd);

    expect(fixBlock).toContain("requestArtifactRepair");
    expect(fixBlock).toContain("createArtifactRepairAttemptIdentity()");
    expect(fixBlock).not.toContain("sendMessage(");
    expect(fixBlock).not.toContain("/api/chat");

    const panelSource = readFileSync(
      resolve(process.cwd(), "src/components/chat/artifact-preview-panel.tsx"),
      "utf8",
    );
    const handleFixStart = panelSource.indexOf("const handleFixWithAI = useCallback(");
    const handleApplyStart = panelSource.indexOf("const handleApplyProposal = useCallback(");
    expect(handleFixStart).toBeGreaterThan(-1);
    expect(handleApplyStart).toBeGreaterThan(handleFixStart);
    const handleFixBlock = panelSource.slice(handleFixStart, handleApplyStart);

    // Mobile panel must NOT be closed immediately when starting repair
    expect(handleFixBlock).not.toContain("onClose()");
  });

  it("preserves the exact same idempotencyKey and attemptToken across transport retries and rotates them for explicit user retries", async () => {
    const seenPayloads: Array<{
      idempotencyKey?: string;
      attemptToken?: string;
    }> = [];
    let attemptCount = 0;

    const flakyTransportFetch: typeof fetch = vi.fn(async (_input, init) => {
      attemptCount += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        idempotencyKey?: string;
        attemptToken?: string;
      };
      seenPayloads.push(body);

      if (attemptCount === 1) {
        throw new TypeError("Failed to fetch");
      }

      return new Response(
        JSON.stringify({
          ok: true,
          repairedCode: "<script>const x = 42;</script>",
          appliedCount: 1,
          lineEnding: "\n",
          model: "gemini-3.5-flash-lite",
          contextTruncated: false,
          omittedRanges: [],
          normalizedErrorCount: 1,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const firstAttemptIdentity = createArtifactRepairAttemptIdentity();
    const firstResult = await requestArtifactRepair({
      artifactKey: "msg-1:html",
      model: "gemini-3.5-flash-lite",
      language: "html",
      code: "<script>const x = missingVar;</script>",
      errors: ["ReferenceError: missingVar is not defined"],
      locale: "en",
      attemptIdentity: firstAttemptIdentity,
      maxTransportRetries: 1,
      transportRetryDelayMs: 0,
      fetchImpl: flakyTransportFetch,
      networkErrorFallback: "Network error",
    });

    expect(firstResult.ok).toBe(true);
    expect(seenPayloads).toHaveLength(2);
    expect(seenPayloads[0]?.idempotencyKey).toBe(
      firstAttemptIdentity.idempotencyKey,
    );
    expect(seenPayloads[0]?.attemptToken).toBe(
      firstAttemptIdentity.attemptToken,
    );
    // Transport retry MUST reuse the exact same key and token
    expect(seenPayloads[1]?.idempotencyKey).toBe(
      seenPayloads[0]?.idempotencyKey,
    );
    expect(seenPayloads[1]?.attemptToken).toBe(seenPayloads[0]?.attemptToken);

    // Format matches Migration 006 constraints
    expect(
      seenPayloads[0]!.idempotencyKey!.length,
    ).toBeGreaterThanOrEqual(MIN_ARTIFACT_REPAIR_IDEMPOTENCY_KEY_CHARS);
    expect(seenPayloads[0]!.idempotencyKey!).toMatch(
      ARTIFACT_REPAIR_IDEMPOTENCY_KEY_REGEX,
    );
    expect(
      seenPayloads[0]!.attemptToken!.length,
    ).toBeGreaterThanOrEqual(MIN_ARTIFACT_REPAIR_ATTEMPT_TOKEN_CHARS);
    expect(seenPayloads[0]!.attemptToken!).toMatch(
      ARTIFACT_REPAIR_ATTEMPT_TOKEN_REGEX,
    );

    // Explicit user retry creates a brand-new key and token
    const secondAttemptIdentity = createArtifactRepairAttemptIdentity();
    expect(secondAttemptIdentity.idempotencyKey).not.toBe(
      firstAttemptIdentity.idempotencyKey,
    );
    expect(secondAttemptIdentity.attemptToken).not.toBe(
      firstAttemptIdentity.attemptToken,
    );

    const secondPayloads: Array<{
      idempotencyKey?: string;
      attemptToken?: string;
    }> = [];
    const okFetch: typeof fetch = vi.fn(async (_input, init) => {
      secondPayloads.push(
        JSON.parse(String(init?.body ?? "{}")) as {
          idempotencyKey?: string;
          attemptToken?: string;
        },
      );
      return new Response(
        JSON.stringify({
          error: "RESERVATION_CLOSED",
          message: "Reservation closed; please retry.",
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );
    });

    const conflictResult = await requestArtifactRepair({
      artifactKey: "msg-1:html",
      model: "gemini-3.5-flash-lite",
      language: "html",
      code: "<script>const x = missingVar;</script>",
      errors: ["ReferenceError: missingVar is not defined"],
      locale: "en",
      attemptIdentity: secondAttemptIdentity,
      transportRetryDelayMs: 0,
      fetchImpl: okFetch,
      networkErrorFallback: "Network error",
    });

    expect(conflictResult.ok).toBe(false);
    if (!conflictResult.ok) {
      expect(conflictResult.errorCode).toBe("RESERVATION_CLOSED");
      expect(conflictResult.canRetry).toBe(true);
    }
    expect(secondPayloads).toHaveLength(1);
    expect(secondPayloads[0]?.idempotencyKey).toBe(
      secondAttemptIdentity.idempotencyKey,
    );
    expect(secondPayloads[0]?.idempotencyKey).not.toBe(
      firstAttemptIdentity.idempotencyKey,
    );
  });

  it("stops transport retries immediately if aborted during retry backoff", async () => {
    const controller = new AbortController();
    let callCount = 0;
    const networkFailFetch: typeof fetch = vi.fn(async () => {
      callCount += 1;
      setTimeout(() => controller.abort(), 5);
      throw new TypeError("Network reset");
    });

    const res = await requestArtifactRepair({
      artifactKey: "msg-1:html",
      model: "gemini-3.5-flash-lite",
      language: "html",
      code: "<div>test</div>",
      errors: ["Error"],
      locale: "en",
      signal: controller.signal,
      maxTransportRetries: 2,
      transportRetryDelayMs: 100,
      fetchImpl: networkFailFetch,
      networkErrorFallback: "Network error",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.aborted).toBe(true);
    }
    expect(callCount).toBe(1);
  });
});
