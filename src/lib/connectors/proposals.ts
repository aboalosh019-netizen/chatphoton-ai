import "server-only";

import { randomBytes } from "node:crypto";

import {
  computeConnectorIntegrityMac,
  verifyConnectorIntegrityMac,
} from "@/lib/connectors/crypto";
import { buildDeterministicProposalBranch } from "@/lib/connectors/github-client";
import type {
  ConnectorProposalFileAction,
  ConnectorProposalFileChange,
} from "@/lib/connectors/types";
import {
  MAX_PROPOSAL_DIFF_PREVIEW_BYTES,
  proposalFilesSchema,
  proposalTargetBranchSchema,
  utf8ByteLength,
} from "@/lib/connectors/validation";

/**
 * Server-side helpers for connector edit proposals:
 * - Clean, bounded unified-diff previews.
 * - HMAC-sealed idempotency keys: `connector_edit_proposals` rows are
 *   owner-writable under RLS, so every approved field is sealed with a
 *   server-keyed MAC at creation and re-verified before any GitHub write.
 */

const DIFF_CONTEXT_LINES = 3;
/** Above this LCS table size the diff falls back to a coarse (still valid) hunk. */
const MAX_LCS_CELLS = 4_000_000;
const NO_EOL_MARKER = "\\ No newline at end of file";
const TRUNCATION_MARKER = "\\ Diff preview truncated (exceeds 100 KiB).";

/** Proposals older than this can no longer be applied or rejected (and stop counting toward caps). */
export const PROPOSAL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** True when `createdAt` is missing/unparseable or older than `PROPOSAL_MAX_AGE_MS`. */
export function isProposalExpired(createdAt: string | null | undefined, nowMs: number): boolean {
  const created = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(created)) return true;
  return nowMs - created > PROPOSAL_MAX_AGE_MS;
}

/** Counts `+`/`-` lines of a unified diff, excluding `---`/`+++` file headers. */
export function countUnifiedDiffChanges(diff: string): {
  readonly additions: number;
  readonly deletions: number;
} {
  let additions = 0;
  let deletions = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith("+")) additions += 1;
    else if (line.startsWith("-")) deletions += 1;
  }
  return { additions, deletions };
}

const INTEGRITY_PURPOSE = "connector-edit-proposal";
const PROPOSAL_KEY_PATTERN = /^pv1\.([0-9a-f]{16})\.([0-9a-f]{64})$/;

export interface UnifiedDiffResult {
  readonly diff: string;
  readonly additions: number;
  readonly deletions: number;
  readonly truncated: boolean;
}

interface DiffLine {
  /** Line text including its trailing `\n` (absent only on a final line without EOL). */
  readonly raw: string;
}

function splitDiffLines(text: string | null): DiffLine[] {
  if (!text) return [];
  const parts = text.split("\n");
  const lines: DiffLine[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const isLast = i === parts.length - 1;
    if (isLast) {
      if (parts[i] !== "") lines.push({ raw: parts[i]! });
    } else {
      lines.push({ raw: `${parts[i]}\n` });
    }
  }
  return lines;
}

type DiffOp = { readonly kind: " " | "-" | "+"; readonly raw: string };

function computeDiffOps(oldLines: DiffLine[], newLines: DiffLine[]): DiffOp[] {
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix]!.raw === newLines[prefix]!.raw
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix]!.raw ===
      newLines[newLines.length - 1 - suffix]!.raw
  ) {
    suffix += 1;
  }

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i += 1) ops.push({ kind: " ", raw: oldLines[i]!.raw });

  const a = oldLines.slice(prefix, oldLines.length - suffix);
  const b = newLines.slice(prefix, newLines.length - suffix);
  const n = a.length;
  const m = b.length;

  if (n > 0 && m > 0 && (n + 1) * (m + 1) <= MAX_LCS_CELLS) {
    // LCS length table, computed from the end so the walk below is forward.
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i * width + j] =
          a[i]!.raw === b[j]!.raw
            ? table[(i + 1) * width + j + 1]! + 1
            : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i]!.raw === b[j]!.raw) {
        ops.push({ kind: " ", raw: a[i]!.raw });
        i += 1;
        j += 1;
      } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
        ops.push({ kind: "-", raw: a[i]!.raw });
        i += 1;
      } else {
        ops.push({ kind: "+", raw: b[j]!.raw });
        j += 1;
      }
    }
    for (; i < n; i += 1) ops.push({ kind: "-", raw: a[i]!.raw });
    for (; j < m; j += 1) ops.push({ kind: "+", raw: b[j]!.raw });
  } else {
    for (const line of a) ops.push({ kind: "-", raw: line.raw });
    for (const line of b) ops.push({ kind: "+", raw: line.raw });
  }

  for (let k = oldLines.length - suffix; k < oldLines.length; k += 1) {
    ops.push({ kind: " ", raw: oldLines[k]!.raw });
  }
  return ops;
}

function renderOp(op: DiffOp): string[] {
  const hasEol = op.raw.endsWith("\n");
  const text = hasEol ? op.raw.slice(0, -1) : op.raw;
  return hasEol ? [`${op.kind}${text}`] : [`${op.kind}${text}`, NO_EOL_MARKER];
}

/**
 * Builds a clean unified diff (3 lines of context) for one proposal file.
 * Output is capped at `MAX_PROPOSAL_DIFF_PREVIEW_BYTES` with an explicit
 * truncation marker so it always satisfies validation and DB limits.
 */
export function buildUnifiedDiff(params: {
  readonly path: string;
  readonly action: ConnectorProposalFileAction;
  readonly oldContent: string | null;
  readonly newContent: string | null;
}): UnifiedDiffResult {
  const oldText = params.action === "create" ? null : params.oldContent;
  const newText = params.action === "delete" ? null : params.newContent;
  const ops = computeDiffOps(splitDiffLines(oldText), splitDiffLines(newText));

  const header = [
    params.action === "create" ? "--- /dev/null" : `--- a/${params.path}`,
    params.action === "delete" ? "+++ /dev/null" : `+++ b/${params.path}`,
  ];

  // Prefix counts of old/new line numbers before each op.
  const oldBefore = new Array<number>(ops.length + 1);
  const newBefore = new Array<number>(ops.length + 1);
  oldBefore[0] = 0;
  newBefore[0] = 0;
  let additions = 0;
  let deletions = 0;
  for (let k = 0; k < ops.length; k += 1) {
    const kind = ops[k]!.kind;
    if (kind === "+") additions += 1;
    if (kind === "-") deletions += 1;
    oldBefore[k + 1] = oldBefore[k]! + (kind === "+" ? 0 : 1);
    newBefore[k + 1] = newBefore[k]! + (kind === "-" ? 0 : 1);
  }

  const body: string[] = [];
  let k = 0;
  while (k < ops.length) {
    if (ops[k]!.kind === " ") {
      k += 1;
      continue;
    }
    const start = Math.max(0, k - DIFF_CONTEXT_LINES);
    let lastChange = k;
    let scan = k;
    while (scan < ops.length) {
      if (ops[scan]!.kind !== " ") {
        lastChange = scan;
        scan += 1;
        continue;
      }
      let runEnd = scan;
      while (runEnd < ops.length && ops[runEnd]!.kind === " ") runEnd += 1;
      if (runEnd < ops.length && runEnd - scan <= DIFF_CONTEXT_LINES * 2) {
        scan = runEnd;
        continue;
      }
      break;
    }
    const end = Math.min(ops.length, lastChange + 1 + DIFF_CONTEXT_LINES);

    const oldCount = oldBefore[end]! - oldBefore[start]!;
    const newCount = newBefore[end]! - newBefore[start]!;
    const oldStart = oldCount === 0 ? oldBefore[start]! : oldBefore[start]! + 1;
    const newStart = newCount === 0 ? newBefore[start]! : newBefore[start]! + 1;
    body.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (let idx = start; idx < end; idx += 1) {
      body.push(...renderOp(ops[idx]!));
    }
    k = end;
  }

  const budget = MAX_PROPOSAL_DIFF_PREVIEW_BYTES - utf8ByteLength(TRUNCATION_MARKER) - 2;
  const lines = [...header, ...body];
  const kept: string[] = [];
  let bytes = 0;
  let truncated = false;
  for (const line of lines) {
    const lineBytes = utf8ByteLength(line) + 1;
    if (bytes + lineBytes > budget) {
      truncated = true;
      break;
    }
    kept.push(line);
    bytes += lineBytes;
  }
  if (truncated) kept.push(TRUNCATION_MARKER);

  return { diff: `${kept.join("\n")}\n`, additions, deletions, truncated };
}

/**
 * True when a generated diff gives the user something real to approve: the
 * right file headers, at least one hunk and one changed line, and (unless the
 * preview was truncated) counts that match its body. Deleting an empty file is
 * the only change without a hunk.
 */
export function isReviewableDiff(
  result: UnifiedDiffResult,
  action: ConnectorProposalFileAction,
  oldContent: string | null,
): boolean {
  const lines = result.diff.split("\n");
  if (!lines[0]?.startsWith("--- ") || !lines[1]?.startsWith("+++ ")) return false;
  if (result.additions + result.deletions === 0) return action === "delete" && oldContent === "";
  if (result.truncated) return true;
  if (!lines[2]?.startsWith("@@ ")) return false;
  const counted = countUnifiedDiffChanges(result.diff);
  return counted.additions === result.additions && counted.deletions === result.deletions;
}

/** Fields sealed by the proposal integrity MAC (everything shown to and approved by the user). */
export interface SealedProposalFields {
  readonly userId: string;
  readonly provider: "github";
  readonly owner: string;
  readonly repo: string;
  readonly baseBranch: string;
  readonly baseSha: string;
  readonly title: string;
  readonly description: string;
  readonly files: readonly ConnectorProposalFileChange[];
}

function canonicalProposalMessage(nonce: string, fields: SealedProposalFields): string {
  return JSON.stringify([
    "chatphoton-connector-proposal",
    1,
    nonce,
    fields.userId,
    fields.provider,
    fields.owner,
    fields.repo,
    fields.baseBranch,
    fields.baseSha.toLowerCase(),
    fields.title,
    fields.description,
    fields.files.map((file) => [
      file.path,
      file.action,
      file.action === "delete" ? null : (file.content ?? null),
      file.diffPreview,
    ]),
  ]);
}

/**
 * Mints a sealed idempotency key `pv1.<nonce>.<hmac>` (85 chars, matches
 * `connectorIdempotencyKeySchema`). Throws `ConnectorConfigError` when the
 * connector key is not configured.
 */
export function mintSealedProposalKey(
  fields: SealedProposalFields,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const nonce = randomBytes(8).toString("hex");
  const mac = computeConnectorIntegrityMac(
    INTEGRITY_PURPOSE,
    canonicalProposalMessage(nonce, fields),
    env,
  );
  return `pv1.${nonce}.${mac}`;
}

/** Verifies a sealed idempotency key against the current row fields. */
export function verifySealedProposalKey(
  idempotencyKey: string,
  fields: SealedProposalFields,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const match = PROPOSAL_KEY_PATTERN.exec(
    typeof idempotencyKey === "string" ? idempotencyKey : "",
  );
  if (!match) return false;
  return verifyConnectorIntegrityMac(
    INTEGRITY_PURPOSE,
    canonicalProposalMessage(match[1]!, fields),
    match[2]!,
    env,
  );
}

/** Minimal row shape needed to verify a stored proposal. */
export interface StoredProposalRowLike {
  readonly user_id: string;
  readonly provider: string;
  readonly owner: string;
  readonly repo: string;
  readonly base_branch: string;
  readonly base_sha: string;
  readonly target_branch: string;
  readonly title: string;
  readonly description: string;
  readonly files_json: unknown;
  readonly idempotency_key: string;
}

export type StoredProposalVerification =
  | {
      readonly ok: true;
      readonly files: readonly ConnectorProposalFileChange[];
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Full pre-write revalidation of a stored proposal row:
 * owner, provider, file list/contents (schema + exact equality), deterministic
 * target branch, and the server MAC over every approved field.
 */
export function verifyStoredProposal(
  row: StoredProposalRowLike,
  expectedUserId: string,
  env: NodeJS.ProcessEnv = process.env,
): StoredProposalVerification {
  if (row.user_id !== expectedUserId) {
    return { ok: false, reason: "Proposal ownership mismatch." };
  }
  if (row.provider !== "github") {
    return { ok: false, reason: "Unsupported proposal provider." };
  }

  const parsedFiles = proposalFilesSchema.safeParse(row.files_json);
  if (!parsedFiles.success) {
    return { ok: false, reason: "Proposal files failed validation." };
  }
  const files = parsedFiles.data as ConnectorProposalFileChange[];
  const rawFiles = row.files_json as readonly Record<string, unknown>[];
  for (let i = 0; i < files.length; i += 1) {
    const raw = rawFiles[i];
    const checked = files[i]!;
    if (
      !raw ||
      raw.path !== checked.path ||
      raw.action !== checked.action ||
      (checked.action !== "delete" && raw.content !== checked.content) ||
      raw.diffPreview !== checked.diffPreview
    ) {
      return { ok: false, reason: "Proposal files were altered." };
    }
  }

  const expectedBranch = buildDeterministicProposalBranch({
    title: row.title,
    idempotencyKey: row.idempotency_key,
  });
  if (
    row.target_branch !== expectedBranch ||
    !proposalTargetBranchSchema.safeParse(row.target_branch).success ||
    row.target_branch.toLowerCase() === row.base_branch.toLowerCase()
  ) {
    return { ok: false, reason: "Proposal target branch is invalid." };
  }

  const sealed = verifySealedProposalKey(
    row.idempotency_key,
    {
      userId: row.user_id,
      provider: "github",
      owner: row.owner,
      repo: row.repo,
      baseBranch: row.base_branch,
      baseSha: row.base_sha,
      title: row.title,
      description: row.description,
      files,
    },
    env,
  );
  if (!sealed) {
    return { ok: false, reason: "Proposal integrity check failed." };
  }
  return { ok: true, files };
}
