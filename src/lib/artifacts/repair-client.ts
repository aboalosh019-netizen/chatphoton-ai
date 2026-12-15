import type { Locale } from "@/config/i18n";
import type { VerifiedModelId } from "@/config/models";
import type { ArtifactRepairLanguage } from "@/lib/validation/artifact-repair";

export type ArtifactRepairStatus = "idle" | "loading" | "success" | "error";

export interface ArtifactRepairProposal {
  readonly artifactKey: string;
  readonly baseCode: string;
  readonly repairedCode: string;
  readonly appliedCount: number;
  readonly model: string;
  readonly contextTruncated: boolean;
}

export interface ArtifactRepairState {
  readonly status: ArtifactRepairStatus;
  readonly artifactKey: string | null;
  readonly proposal: ArtifactRepairProposal | null;
  readonly error: string | null;
  readonly errorCode: string | null;
  readonly canRetry: boolean;
}

export const INITIAL_ARTIFACT_REPAIR_STATE: ArtifactRepairState = {
  status: "idle",
  artifactKey: null,
  proposal: null,
  error: null,
  errorCode: null,
  canRetry: false,
};

export interface ArtifactRepairApiSuccess {
  readonly ok: true;
  readonly repairedCode: string;
  readonly appliedCount: number;
  readonly lineEnding: "\n" | "\r\n";
  readonly model: string;
  readonly contextTruncated: boolean;
  readonly omittedRanges: readonly { readonly startLine: number; readonly endLine: number }[];
  readonly normalizedErrorCount: number;
}

export interface ArtifactRepairApiError {
  readonly error?: string;
  readonly message?: string;
  readonly patchErrorCode?: string;
  readonly retryAfterSeconds?: number;
}

export type ArtifactRepairRequestResult =
  | { readonly ok: true; readonly proposal: ArtifactRepairProposal }
  | {
      readonly ok: false;
      readonly aborted?: boolean;
      readonly errorCode: string;
      readonly message: string;
      readonly canRetry: boolean;
    };

export function buildArtifactKey(artifact: {
  readonly messageId: string;
  readonly language: string;
}): string {
  return `${artifact.messageId}:${artifact.language.toLowerCase()}`;
}

export function normalizeRepairLanguage(
  language: string,
): ArtifactRepairLanguage | null {
  const lower = language.trim().toLowerCase();
  if (lower === "html" || lower === "htm" || lower === "svg") {
    return lower;
  }
  return null;
}

/**
 * Verifies that a repair proposal still targets the active artifact and exact
 * unmodified editor snapshot it was computed against, preventing stale responses
 * from overwriting newer user edits or a different artifact.
 */
export function isProposalApplicable(
  proposal: ArtifactRepairProposal | null,
  currentArtifactKey: string | null,
  currentCode: string,
): boolean {
  if (!proposal || !currentArtifactKey) return false;
  return (
    proposal.artifactKey === currentArtifactKey &&
    proposal.baseCode === currentCode
  );
}

export interface ArtifactRepairAttemptIdentity {
  readonly idempotencyKey: string;
  readonly attemptToken: string;
}

export const DEFAULT_REPAIR_TRANSPORT_RETRIES = 1;
export const DEFAULT_REPAIR_TRANSPORT_RETRY_DELAY_MS = 250;

function generateRandomHex(byteLength: number): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(byteLength);
    cryptoObj.getRandomValues(bytes);
    let hex = "";
    for (const byte of bytes) {
      hex += byte.toString(16).padStart(2, "0");
    }
    return hex;
  }

  let fallback = "";
  while (fallback.length < byteLength * 2) {
    fallback += Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, "0");
  }
  return fallback.slice(0, byteLength * 2);
}

/**
 * Generates a fresh, cryptographically random `(idempotencyKey, attemptToken)`
 * pair compliant with Migration 006 constraints.
 *
 * Call this ONCE per explicit user repair or Retry action; reuse the same
 * identity across automatic transport retries of that single attempt.
 */
export function createArtifactRepairAttemptIdentity(): ArtifactRepairAttemptIdentity {
  const cryptoObj = globalThis.crypto;
  const keySuffix =
    cryptoObj && typeof cryptoObj.randomUUID === "function"
      ? cryptoObj.randomUUID()
      : generateRandomHex(16);

  return {
    idempotencyKey: `repair:${keySuffix}`,
    attemptToken: generateRandomHex(32),
  };
}

function waitWithAbort(
  delayMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }
  if (delayMs <= 0) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const NON_RETRYABLE_ERROR_CODES = new Set([
  "UNAUTHORIZED",
  "PRO_REQUIRED",
  "EMAIL_NOT_CONFIRMED",
  "QUOTA_EXCEEDED",
  "UNKNOWN_MODEL",
  "PROVIDER_NOT_CONFIGURED",
  "FORBIDDEN_ORIGIN",
]);

export async function requestArtifactRepair(params: {
  readonly artifactKey: string;
  readonly model: VerifiedModelId;
  readonly language: ArtifactRepairLanguage;
  readonly code: string;
  readonly errors: readonly string[];
  readonly locale: Locale;
  readonly attemptIdentity?: ArtifactRepairAttemptIdentity;
  readonly maxTransportRetries?: number;
  readonly transportRetryDelayMs?: number;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly networkErrorFallback: string;
}): Promise<ArtifactRepairRequestResult> {
  const fetchFn = params.fetchImpl ?? fetch;
  const attemptIdentity =
    params.attemptIdentity ?? createArtifactRepairAttemptIdentity();
  const maxTransportRetries = Math.max(
    0,
    Math.min(
      3,
      Math.floor(params.maxTransportRetries ?? DEFAULT_REPAIR_TRANSPORT_RETRIES),
    ),
  );
  const transportRetryDelayMs = Math.max(
    0,
    Math.floor(
      params.transportRetryDelayMs ?? DEFAULT_REPAIR_TRANSPORT_RETRY_DELAY_MS,
    ),
  );

  const requestBody = JSON.stringify({
    model: params.model,
    language: params.language,
    code: params.code,
    errors: params.errors,
    locale: params.locale,
    idempotencyKey: attemptIdentity.idempotencyKey,
    attemptToken: attemptIdentity.attemptToken,
  });

  let response: Response | null = null;
  for (let attempt = 0; attempt <= maxTransportRetries; attempt += 1) {
    if (params.signal?.aborted) {
      return {
        ok: false,
        aborted: true,
        errorCode: "REPAIR_ABORTED",
        message: "",
        canRetry: false,
      };
    }

    try {
      response = await fetchFn("/api/artifacts/repair", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: requestBody,
        signal: params.signal,
      });
      break;
    } catch (err) {
      if (
        params.signal?.aborted ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return {
          ok: false,
          aborted: true,
          errorCode: "REPAIR_ABORTED",
          message: "",
          canRetry: false,
        };
      }

      if (attempt < maxTransportRetries) {
        const shouldContinue = await waitWithAbort(
          transportRetryDelayMs,
          params.signal,
        );
        if (!shouldContinue) {
          return {
            ok: false,
            aborted: true,
            errorCode: "REPAIR_ABORTED",
            message: "",
            canRetry: false,
          };
        }
        continue;
      }

      return {
        ok: false,
        errorCode: "NETWORK_ERROR",
        message: params.networkErrorFallback,
        canRetry: true,
      };
    }
  }

  if (!response) {
    return {
      ok: false,
      errorCode: "NETWORK_ERROR",
      message: params.networkErrorFallback,
      canRetry: true,
    };
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errPayload =
      payload && typeof payload === "object"
        ? (payload as ArtifactRepairApiError)
        : {};
    const errorCode =
      typeof errPayload.error === "string"
        ? errPayload.error
        : `HTTP_${response.status}`;
    const message =
      typeof errPayload.message === "string" && errPayload.message.trim().length > 0
        ? errPayload.message
        : params.networkErrorFallback;
    return {
      ok: false,
      errorCode,
      message,
      canRetry: !NON_RETRYABLE_ERROR_CODES.has(errorCode),
    };
  }

  const data = payload as Partial<ArtifactRepairApiSuccess> | null;
  if (
    !data ||
    data.ok !== true ||
    typeof data.repairedCode !== "string" ||
    data.repairedCode.length === 0 ||
    typeof data.appliedCount !== "number"
  ) {
    return {
      ok: false,
      errorCode: "INVALID_RESPONSE",
      message: params.networkErrorFallback,
      canRetry: true,
    };
  }

  return {
    ok: true,
    proposal: {
      artifactKey: params.artifactKey,
      baseCode: params.code,
      repairedCode: data.repairedCode,
      appliedCount: data.appliedCount,
      model: typeof data.model === "string" ? data.model : params.model,
      contextTruncated: data.contextTruncated === true,
    },
  };
}

export interface RepairDiffLine {
  readonly kind: "context" | "removed" | "added";
  readonly text: string;
}

export interface RepairDiffPreview {
  readonly lines: readonly RepairDiffLine[];
  readonly removedCount: number;
  readonly addedCount: number;
  readonly truncated: boolean;
}

/**
 * Computes a compact, bounded line-oriented diff preview around the changed
 * span between `originalCode` and `repairedCode` for explicit user approval.
 */
export function computeRepairDiffPreview(
  originalCode: string,
  repairedCode: string,
  maxDisplayLines = 80,
): RepairDiffPreview {
  const oldLines = originalCode.split(/\r?\n/);
  const newLines = repairedCode.split(/\r?\n/);

  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const removedSlice = oldLines.slice(prefix, oldLines.length - suffix);
  const addedSlice = newLines.slice(prefix, newLines.length - suffix);

  const leadingContextStart = Math.max(0, prefix - 2);
  const trailingContextEnd = Math.min(
    oldLines.length,
    oldLines.length - suffix + 2,
  );

  const allLines: RepairDiffLine[] = [];

  for (let i = leadingContextStart; i < prefix; i += 1) {
    allLines.push({ kind: "context", text: oldLines[i] ?? "" });
  }
  for (const line of removedSlice) {
    allLines.push({ kind: "removed", text: line });
  }
  for (const line of addedSlice) {
    allLines.push({ kind: "added", text: line });
  }
  for (let i = oldLines.length - suffix; i < trailingContextEnd; i += 1) {
    allLines.push({ kind: "context", text: oldLines[i] ?? "" });
  }

  const truncated = allLines.length > maxDisplayLines;
  return {
    lines: truncated ? allLines.slice(0, maxDisplayLines) : allLines,
    removedCount: removedSlice.length,
    addedCount: addedSlice.length,
    truncated,
  };
}
