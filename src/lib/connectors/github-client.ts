import "server-only";

import { createHash } from "node:crypto";

import { scrubSensitiveTokens } from "@/lib/connectors/crypto";
import type {
  ApplyProposalInput,
  ApplyProposalResult,
  ConnectorAccountIdentity,
  ConnectorBranch,
  ConnectorCapabilities,
  ConnectorCodeSearchHit,
  ConnectorErrorCode,
  ConnectorExecutionContext,
  ConnectorProvider,
  ConnectorRepository,
  ConnectorTreeEntry,
  ConnectorTreeEntryType,
  ListBranchesResult,
  ListRepositoriesOptions,
  ListRepositoriesResult,
  ListTreeInput,
  ListTreeResult,
  ReadFileInput,
  RawTextFileResult,
  ReadFileResult,
  SearchCodeInput,
  SearchCodeResult,
} from "@/lib/connectors/types";
import {
  FILE_READ_MAX_BYTES,
  MAX_PROPOSAL_FILE_BYTES,
  PROPOSAL_BRANCH_PREFIX,
  TREE_MAX_ENTRIES,
  applyEditProposalInputSchema,
  githubBranchNameSchema,
  githubRefSchema,
  githubRepoIdentifierObjectSchema,
  isProtectedBranchName,
  isSensitiveSecretPath,
  isValidGitBranchName,
  listRepositoriesOptionsSchema,
  listTreeInputSchema,
  proposalTargetBranchSchema,
  readFileInputSchema,
  searchCodeInputSchema,
  SENSITIVE_SECRET_READ_MESSAGE,
  validateRepoRelativePath,
} from "@/lib/connectors/validation";

export { FILE_READ_MAX_BYTES, TREE_MAX_ENTRIES };

/**
 * Hardcoded GitHub REST API origin.
 * Never configurable via user input, options, or URL parameters (SSRF protection).
 */
export const GITHUB_API_BASE_URL = "https://api.github.com" as const;
export const GITHUB_API_VERSION = "2022-11-28" as const;
export const DEFAULT_GITHUB_TIMEOUT_MS = 15_000 as const;

const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_SAME_ORIGIN_REDIRECTS = 2;

const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
const TREE_MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MiB raw tree payload cap before filtering
const FILE_READ_MAX_RESPONSE_BYTES = 256 * 1024; // 256 KiB JSON envelope cap for 64 KiB Base64 files
const RAW_FILE_READ_MAX_RESPONSE_BYTES = 384 * 1024; // JSON envelope cap for 100 KiB Base64 files

export const SEARCH_MAX_FRAGMENTS_PER_HIT = 3 as const;
export const SEARCH_MAX_FRAGMENT_CHARS = 240 as const;

const IGNORED_TREE_DIRECTORIES: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
]);

const IGNORED_LOCKFILE_NAMES: ReadonlySet<string> = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "bun.lock",
  "cargo.lock",
  "gemfile.lock",
  "poetry.lock",
  "pipfile.lock",
  "composer.lock",
  "go.sum",
  "podfile.lock",
  "packages.lock.json",
  "flake.lock",
]);

const BINARY_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".bmp",
  ".tiff",
  ".tif",
  ".psd",
  ".icns",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".mp3",
  ".mp4",
  ".wav",
  ".ogg",
  ".webm",
  ".mov",
  ".avi",
  ".flac",
  ".m4a",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
  ".7z",
  ".rar",
  ".pdf",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".wasm",
  ".pyc",
  ".pyo",
  ".class",
  ".jar",
  ".war",
  ".o",
  ".a",
  ".sqlite",
  ".sqlite3",
  ".db",
  ".ds_store",
]);

const PROPOSAL_ID_TRAILER_KEY = "ChatPhoton-Proposal-Id";
const IDEMPOTENCY_TRAILER_KEY = "ChatPhoton-Idempotency-Key";

export interface ConnectorErrorDetails {
  readonly retryAfterSeconds?: number | null;
  readonly rateLimitResetAt?: string | null;
}

/**
 * Sanitized, typed error raised by connector operations.
 * Guarantees zero exposure of PATs, OAuth tokens, or Authorization headers.
 */
export class ConnectorError extends Error {
  readonly code: ConnectorErrorCode;
  readonly statusCode: number;
  readonly retryAfterSeconds: number | null;
  readonly rateLimitResetAt: string | null;

  constructor(
    code: ConnectorErrorCode,
    statusCode: number,
    message: string,
    options?: ConnectorErrorDetails & { readonly secretToScrub?: string },
  ) {
    super(sanitizeConnectorMessage(message, options?.secretToScrub));
    this.name = "ConnectorError";
    this.code = code;
    this.statusCode = statusCode;
    this.retryAfterSeconds = options?.retryAfterSeconds ?? null;
    this.rateLimitResetAt = options?.rateLimitResetAt ?? null;
  }
}

export function isConnectorError(error: unknown): error is ConnectorError {
  return error instanceof ConnectorError;
}

function replaceLiteralSecret(text: string, secret: string): string {
  if (!secret) return text;
  let out = text.split(secret).join("[REDACTED_TOKEN]");
  const trimmed = secret.trim();
  if (trimmed && trimmed !== secret) {
    out = out.split(trimmed).join("[REDACTED_TOKEN]");
  }
  try {
    const encoded = encodeURIComponent(trimmed || secret);
    if (encoded && encoded !== secret) {
      out = out.split(encoded).join("[REDACTED_TOKEN]");
    }
  } catch {
    // Ignore malformed URI sequence in synthetic strings
  }
  return out;
}

export function sanitizeConnectorMessage(
  rawMessage: string,
  secretToScrub?: string,
): string {
  if (!rawMessage) return "Connector request failed.";
  let cleaned = rawMessage;
  if (secretToScrub) {
    cleaned = replaceLiteralSecret(cleaned, secretToScrub);
  }
  cleaned = scrubSensitiveTokens(cleaned);
  cleaned = cleaned.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+/g, " ").trim();
  if (cleaned.length > 320) {
    cleaned = `${cleaned.slice(0, 319)}…`;
  }
  return cleaned || "Connector request failed.";
}

function encodePathSegments(relativePath: string): string {
  return relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function buildStrictGitHubUrl(
  pathname: string,
  query?: Record<string, string | number | undefined>,
): URL {
  if (
    !pathname.startsWith("/") ||
    pathname.startsWith("//") ||
    pathname.includes("\\") ||
    pathname.includes("..")
  ) {
    throw new ConnectorError(
      "CONNECTOR_VALIDATION_ERROR",
      400,
      "Invalid GitHub API request path.",
    );
  }

  const url = new URL(pathname, GITHUB_API_BASE_URL);
  if (
    url.origin !== GITHUB_API_BASE_URL ||
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new ConnectorError(
      "CONNECTOR_VALIDATION_ERROR",
      400,
      "Refusing request outside hardcoded https://api.github.com origin.",
    );
  }

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return url;
}

function getExtensionLower(filePath: string): string {
  const baseName = filePath.split("/").pop() ?? "";
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx <= 0) {
    // Dotfiles like `.DS_Store`
    return baseName.startsWith(".") ? baseName.toLowerCase() : "";
  }
  return baseName.slice(dotIdx).toLowerCase();
}

export function isBinaryAssetPath(filePath: string): boolean {
  const baseName = (filePath.split("/").pop() ?? "").toLowerCase();
  if (baseName === ".ds_store") return true;
  const ext = getExtensionLower(filePath);
  return ext.length > 0 && BINARY_FILE_EXTENSIONS.has(ext);
}

export function shouldIgnoreRepositoryPath(filePath: string): boolean {
  const pathCheck = validateRepoRelativePath(filePath);
  if (!pathCheck.valid) return true;

  const segments = filePath.split("/");
  for (const segment of segments) {
    if (IGNORED_TREE_DIRECTORIES.has(segment.toLowerCase())) {
      return true;
    }
  }

  const baseName = (segments[segments.length - 1] ?? "").toLowerCase();
  if (IGNORED_LOCKFILE_NAMES.has(baseName)) {
    return true;
  }

  if (isBinaryAssetPath(filePath)) {
    return true;
  }

  return false;
}

function decodeUtf8TextOrRejectBinary(
  bytes: Uint8Array,
  filePath: string,
): string {
  if (isBinaryAssetPath(filePath)) {
    throw new ConnectorError(
      "CONNECTOR_VALIDATION_ERROR",
      415,
      `Binary asset '${filePath}' cannot be read as UTF-8 text.`,
    );
  }

  if (bytes.byteLength === 0) {
    return "";
  }

  // NUL byte check (Git standard binary heuristic across full bounded <= 64 KiB buffer)
  for (let i = 0; i < bytes.byteLength; i += 1) {
    if (bytes[i] === 0) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        415,
        `Binary file '${filePath}' is not supported by readFile.`,
      );
    }
  }

  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ConnectorError(
      "CONNECTOR_VALIDATION_ERROR",
      415,
      `File '${filePath}' contains non-UTF-8 binary data and cannot be read.`,
    );
  }

  // Reject high-density non-whitespace control characters
  let suspiciousControlCount = 0;
  for (let i = 0; i < decoded.length; i += 1) {
    const code = decoded.charCodeAt(i);
    if (
      (code >= 0x01 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      suspiciousControlCount += 1;
    }
  }
  if (
    suspiciousControlCount > 0 &&
    suspiciousControlCount / decoded.length > 0.05
  ) {
    throw new ConnectorError(
      "CONNECTOR_VALIDATION_ERROR",
      415,
      `File '${filePath}' appears to be binary content and cannot be read.`,
    );
  }

  return decoded;
}

function formatLineNumberedSlice(
  text: string,
  requestedStart?: number,
  requestedEnd?: number,
): {
  readonly content: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly totalLines: number;
} {
  if (text.length === 0) {
    return {
      content: "",
      startLine: 0,
      endLine: 0,
      totalLines: 0,
    };
  }

  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const totalLines = lines.length;
  const startLine = requestedStart ?? 1;
  if (startLine > totalLines) {
    return {
      content: "",
      startLine,
      endLine: totalLines,
      totalLines,
    };
  }

  const endLine = Math.min(requestedEnd ?? totalLines, totalLines);
  const numbered = lines
    .slice(startLine - 1, endLine)
    .map((line, idx) => `${startLine + idx}: ${line}`)
    .join("\n");

  return {
    content: numbered,
    startLine,
    endLine,
    totalLines,
  };
}

/**
 * Derives a deterministic, collision-resistant branch name in the exact shape
 * `photon-ai/<slug>-<shortid>` from the proposal title and idempotency key.
 */
export function buildDeterministicProposalBranch(params: {
  readonly title: string;
  readonly idempotencyKey: string;
}): string {
  const slugBase = params.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36)
    .replace(/-+$/g, "");

  const slug = slugBase.length > 0 ? slugBase : "proposal";
  const shortId = createHash("sha256")
    .update(params.idempotencyKey.trim(), "utf8")
    .digest("hex")
    .slice(0, 8);

  return `${PROPOSAL_BRANCH_PREFIX}${slug}-${shortId}`;
}

function buildProposalCommitMessage(params: {
  readonly title: string;
  readonly description: string;
  readonly proposalId: string;
  readonly idempotencyKey: string;
}): string {
  const sections = [params.title.trim()];
  const trimmedDesc = params.description.trim();
  if (trimmedDesc.length > 0) {
    sections.push(trimmedDesc);
  }
  sections.push(
    `${PROPOSAL_ID_TRAILER_KEY}: ${params.proposalId}\n${IDEMPOTENCY_TRAILER_KEY}: ${params.idempotencyKey}`,
  );
  return sections.join("\n\n");
}

/** Appended to every connector-created pull request description. */
export const PULL_REQUEST_AI_NOTICE =
  "_This pull request was drafted by ChatPhoton AI and opened after explicit user approval._";

/**
 * Neutralizes GitHub `@mentions` (users and `@org/team`) so an AI-drafted
 * description can never ping people, while leaving e-mail addresses intact.
 */
export function stripGitHubMentions(text: string): string {
  return text.replace(
    /(^|[^A-Za-z0-9_`.@-])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\/[A-Za-z0-9_.-]+)?)/g,
    (_match, lead: string, handle: string) => `${lead}${handle}`,
  );
}

/** Builds the PR body: mention-free description plus a brief AI-generated notice. */
export function buildPullRequestBody(description: string): string {
  const cleaned = stripGitHubMentions(description).trim();
  return cleaned.length > 0
    ? `${cleaned}\n\n---\n${PULL_REQUEST_AI_NOTICE}`
    : PULL_REQUEST_AI_NOTICE;
}

/** Git tree modes the connector is allowed to write. */
type WritableBlobMode = "100644" | "100755";

interface BaseTreeEntryInfo {
  readonly mode: string;
  readonly type: string;
}

type ProposalTreeEntry =
  | {
      readonly path: string;
      readonly mode: WritableBlobMode;
      readonly type: "blob";
      readonly sha: null;
    }
  | {
      readonly path: string;
      readonly mode: WritableBlobMode;
      readonly type: "blob";
      readonly content: string;
    };

const SYMLINK_MODE = "120000";
const SUBMODULE_MODE = "160000";
const DIRECTORY_MODE = "040000";

function describeUnsupportedEntry(info: BaseTreeEntryInfo): string | null {
  if (info.mode === SYMLINK_MODE) return "a symbolic link";
  if (info.mode === SUBMODULE_MODE || info.type === "commit") return "a submodule";
  if (info.mode === DIRECTORY_MODE || info.mode === "40000" || info.type === "tree") {
    return "a directory";
  }
  return null;
}

/**
 * Maps approved file changes onto Git tree entries against the base tree:
 * preserves `100755` executable bits on update/delete, refuses symlinks
 * (`120000`), submodules (`160000`) and directories (including as ancestors),
 * and refuses create/update/delete that contradict the base tree.
 */
export function buildProposalTreeEntries(
  files: ApplyProposalInput["files"],
  baseEntries: ReadonlyMap<string, BaseTreeEntryInfo>,
  secretToScrub?: string,
): ProposalTreeEntry[] {
  const fail = (code: ConnectorErrorCode, status: number, message: string) =>
    new ConnectorError(code, status, message, { secretToScrub });

  return files.map((file) => {
    const segments = file.path.split("/");
    for (let i = 1; i < segments.length; i += 1) {
      const ancestor = baseEntries.get(segments.slice(0, i).join("/"));
      if (!ancestor) break;
      if (ancestor.mode === SYMLINK_MODE || ancestor.mode === SUBMODULE_MODE || ancestor.type === "commit") {
        throw fail(
          "CONNECTOR_VALIDATION_ERROR",
          400,
          `'${file.path}' is inside a symbolic link or submodule and cannot be changed.`,
        );
      }
      if (ancestor.type !== "tree") {
        throw fail("CONNECTOR_CONFLICT", 409, `'${file.path}' conflicts with an existing file.`);
      }
    }

    const existing = baseEntries.get(file.path) ?? null;
    if (existing) {
      const unsupported = describeUnsupportedEntry(existing);
      if (unsupported) {
        throw fail(
          "CONNECTOR_VALIDATION_ERROR",
          400,
          `'${file.path}' is ${unsupported} and cannot be changed by a proposal.`,
        );
      }
    }
    if (file.action === "create" && existing) {
      throw fail("CONNECTOR_CONFLICT", 409, `'${file.path}' already exists on the base commit.`);
    }
    if (file.action !== "create" && !existing) {
      throw fail("CONNECTOR_CONFLICT", 409, `'${file.path}' does not exist on the base commit.`);
    }

    const mode: WritableBlobMode = existing?.mode === "100755" ? "100755" : "100644";
    return file.action === "delete"
      ? { path: file.path, mode, type: "blob" as const, sha: null }
      : { path: file.path, mode, type: "blob" as const, content: file.content ?? "" };
  });
}

function commitMatchesProposalIdempotency(
  commitMessage: string,
  idempotencyKey: string,
): boolean {
  const expectedLine = `${IDEMPOTENCY_TRAILER_KEY}: ${idempotencyKey}`;
  return commitMessage
    .split(/\r?\n/)
    .some((line) => line.trim() === expectedLine);
}

function sanitizeSearchTermsForScopedRepo(rawQuery: string): string {
  // Strip any user/AI-injected repo:, org:, or user: qualifiers so the query
  // can never escape the strict `repo:owner/repo` scope.
  const stripped = rawQuery
    .replace(/(?:^|\s)-?(?:repo|org|user):[^\s]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (stripped.length === 0) {
    throw new ConnectorError(
      "CONNECTOR_VALIDATION_ERROR",
      400,
      "Search query must include search terms beyond repository/org qualifiers.",
    );
  }
  return stripped;
}

function truncateSearchFragment(fragment: string): string {
  const normalized = fragment
    .replace(/\r\n/g, "\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+/g, "")
    .trim();
  if (normalized.length <= SEARCH_MAX_FRAGMENT_CHARS) {
    return normalized;
  }
  return `${normalized.slice(0, SEARCH_MAX_FRAGMENT_CHARS - 1)}…`;
}

function parseRateLimitHeaders(headers: Headers): {
  readonly isRateLimitedHeader: boolean;
  readonly retryAfterSeconds: number | null;
  readonly rateLimitResetAt: string | null;
} {
  const retryAfterRaw = headers.get("retry-after");
  const remainingRaw = headers.get("x-ratelimit-remaining");
  const resetRaw = headers.get("x-ratelimit-reset");

  let retryAfterSeconds: number | null = null;
  if (retryAfterRaw !== null) {
    const parsed = Number.parseInt(retryAfterRaw, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      retryAfterSeconds = parsed;
    }
  }

  let rateLimitResetAt: string | null = null;
  if (resetRaw !== null) {
    const epochSeconds = Number.parseInt(resetRaw, 10);
    if (Number.isFinite(epochSeconds) && epochSeconds > 0) {
      rateLimitResetAt = new Date(epochSeconds * 1000).toISOString();
      if (retryAfterSeconds === null) {
        const deltaSec = Math.ceil(epochSeconds - Date.now() / 1000);
        retryAfterSeconds = Math.max(0, deltaSec);
      }
    }
  }

  const isRateLimitedHeader =
    remainingRaw === "0" || (retryAfterRaw !== null && retryAfterSeconds !== null);

  return {
    isRateLimitedHeader,
    retryAfterSeconds,
    rateLimitResetAt,
  };
}

function hasLinkRelNext(linkHeader: string | null): boolean {
  if (!linkHeader) return false;
  return /<[^>]+>;\s*rel="next"/i.test(linkHeader);
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number,
  secretToScrub: string,
): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        `GitHub API response (${declaredLength} bytes) exceeds maximum allowed size (${maxBytes} bytes).`,
        { secretToScrub },
      );
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        `GitHub API response exceeds maximum allowed size (${maxBytes} bytes).`,
        { secretToScrub },
      );
    }
    return new Uint8Array(ab);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new ConnectorError(
            "CONNECTOR_PAYLOAD_TOO_LARGE",
            413,
            `GitHub API response stream exceeded maximum allowed size (${maxBytes} bytes).`,
            { secretToScrub },
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export interface GitHubConnectorClientOptions {
  /** Optional `fetch` implementation strictly for unit tests (never overrides origin). */
  readonly fetchImpl?: typeof fetch;
  /** Request timeout in milliseconds (`1000`–`60000`, defaults to `15000`). */
  readonly timeoutMs?: number;
}

interface GitHubRequestOptions {
  readonly method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  readonly pathname: string;
  readonly query?: Record<string, string | number | undefined>;
  readonly body?: unknown;
  readonly accept?: string;
  readonly maxResponseBytes?: number;
}

interface GitHubApiResponse<T> {
  readonly status: number;
  readonly headers: Headers;
  readonly data: T;
}

interface GitHubUserPayload {
  readonly login?: unknown;
  readonly avatar_url?: unknown;
}

interface GitHubRepoPayload {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly full_name?: unknown;
  readonly default_branch?: unknown;
  readonly private?: unknown;
  readonly description?: unknown;
  readonly html_url?: unknown;
  readonly updated_at?: unknown;
  readonly owner?: { readonly login?: unknown } | null;
  readonly permissions?: {
    readonly pull?: unknown;
    readonly push?: unknown;
    readonly admin?: unknown;
  } | null;
}

interface GitHubTreeItemPayload {
  readonly path?: unknown;
  readonly mode?: unknown;
  readonly type?: unknown;
  readonly sha?: unknown;
  readonly size?: unknown;
}

interface GitHubTreeResponsePayload {
  readonly sha?: unknown;
  readonly tree?: unknown;
  readonly truncated?: unknown;
}

interface GitHubContentFilePayload {
  readonly type?: unknown;
  readonly encoding?: unknown;
  readonly size?: unknown;
  readonly name?: unknown;
  readonly path?: unknown;
  readonly content?: unknown;
  readonly sha?: unknown;
  readonly html_url?: unknown;
}

interface GitHubSearchCodeResponsePayload {
  readonly total_count?: unknown;
  readonly incomplete_results?: unknown;
  readonly items?: unknown;
}

interface GitHubRefResponsePayload {
  readonly ref?: unknown;
  readonly object?: {
    readonly sha?: unknown;
    readonly type?: unknown;
  } | null;
}

interface GitHubCommitResponsePayload {
  readonly sha?: unknown;
  readonly message?: unknown;
  readonly tree?: { readonly sha?: unknown } | null;
  readonly parents?: readonly { readonly sha?: unknown }[];
}

interface GitHubPullRequestPayload {
  readonly number?: unknown;
  readonly html_url?: unknown;
  readonly state?: unknown;
  readonly head?: { readonly ref?: unknown } | null;
  readonly base?: { readonly ref?: unknown } | null;
}

export class GitHubConnectorClient implements ConnectorProvider<"github"> {
  readonly id = "github" as const;
  readonly displayName = "GitHub" as const;
  readonly capabilities: ConnectorCapabilities = {
    repositories: true,
    fileTree: true,
    fileRead: true,
    codeSearch: true,
    editProposals: true,
  };

  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options?: GitHubConnectorClientOptions) {
    if (options && typeof options === "object") {
      const candidate = options as Record<string, unknown>;
      if (
        "baseUrl" in candidate ||
        "apiUrl" in candidate ||
        "origin" in candidate
      ) {
        throw new ConnectorError(
          "CONNECTOR_VALIDATION_ERROR",
          400,
          "Custom GitHub base URLs are forbidden (hardcoded https://api.github.com only).",
        );
      }
    }

    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch;
    const requestedTimeout = options?.timeoutMs ?? DEFAULT_GITHUB_TIMEOUT_MS;
    this.timeoutMs = Math.min(
      Math.max(Math.trunc(requestedTimeout), MIN_TIMEOUT_MS),
      MAX_TIMEOUT_MS,
    );
  }

  private assertValidExecutionContext(ctx: ConnectorExecutionContext): string {
    if (!ctx || typeof ctx.accessToken !== "string") {
      throw new ConnectorError(
        "CONNECTOR_AUTH_INVALID",
        401,
        "Missing GitHub connector access token.",
      );
    }
    const trimmed = ctx.accessToken.trim();
    if (trimmed.length === 0 || /[\x00-\x20\x7f]/.test(trimmed)) {
      throw new ConnectorError(
        "CONNECTOR_AUTH_INVALID",
        401,
        "Malformed GitHub connector access token.",
        { secretToScrub: ctx.accessToken },
      );
    }
    return trimmed;
  }

  private createRequestSignal(externalSignal?: AbortSignal): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    if (!externalSignal) {
      return timeoutSignal;
    }
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }

  private async requestJson<T>(
    ctx: ConnectorExecutionContext,
    req: GitHubRequestOptions,
  ): Promise<GitHubApiResponse<T>> {
    const token = this.assertValidExecutionContext(ctx);
    const method = req.method ?? "GET";
    const maxBytes = req.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    let currentUrl = buildStrictGitHubUrl(req.pathname, req.query);

    const headers: Record<string, string> = {
      Accept: req.accept ?? "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "User-Agent": "ChatPhoton-AI-Connector/1.0",
    };

    const serializedBody =
      req.body !== undefined ? JSON.stringify(req.body) : undefined;
    if (serializedBody !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
    }

    for (
      let redirectHop = 0;
      redirectHop <= MAX_SAME_ORIGIN_REDIRECTS;
      redirectHop += 1
    ) {
      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl.toString(), {
          method,
          headers,
          body: serializedBody,
          redirect: "manual",
          signal: this.createRequestSignal(ctx.signal),
        });
      } catch (error) {
        if (
          error instanceof DOMException &&
          (error.name === "TimeoutError" || error.name === "AbortError")
        ) {
          throw new ConnectorError(
            "CONNECTOR_UPSTREAM_ERROR",
            504,
            "GitHub API request timed out or was aborted.",
            { secretToScrub: token },
          );
        }
        if (error instanceof Error && /timeout|aborted/i.test(error.name)) {
          throw new ConnectorError(
            "CONNECTOR_UPSTREAM_ERROR",
            504,
            "GitHub API request timed out or was aborted.",
            { secretToScrub: token },
          );
        }
        const rawErr =
          error instanceof Error ? error.message : "Network request failed";
        throw new ConnectorError(
          "CONNECTOR_UPSTREAM_ERROR",
          502,
          `GitHub API network error: ${rawErr}`,
          { secretToScrub: token },
        );
      }

      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.get("location")
      ) {
        await response.body?.cancel().catch(() => undefined);
        if (method !== "GET" || redirectHop === MAX_SAME_ORIGIN_REDIRECTS) {
          throw new ConnectorError(
            "CONNECTOR_UPSTREAM_ERROR",
            502,
            "Refused unexpected redirect from GitHub API.",
            { secretToScrub: token },
          );
        }
        const location = response.headers.get("location") ?? "";
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, GITHUB_API_BASE_URL);
        } catch {
          throw new ConnectorError(
            "CONNECTOR_UPSTREAM_ERROR",
            502,
            "Malformed redirect location from GitHub API.",
            { secretToScrub: token },
          );
        }
        if (
          nextUrl.origin !== GITHUB_API_BASE_URL ||
          nextUrl.protocol !== "https:" ||
          nextUrl.username !== "" ||
          nextUrl.password !== ""
        ) {
          throw new ConnectorError(
            "CONNECTOR_UPSTREAM_ERROR",
            502,
            "Blocked cross-origin redirect from GitHub API (SSRF & credential protection).",
            { secretToScrub: token },
          );
        }
        currentUrl = nextUrl;
        continue;
      }

      const rawBytes = await readBoundedBytes(response, maxBytes, token);
      const rawText =
        rawBytes.byteLength > 0
          ? new TextDecoder("utf-8", { fatal: false }).decode(rawBytes)
          : "";

      if (!response.ok) {
        this.throwMappedHttpError(response, rawText, token);
      }

      if (rawText.trim().length === 0) {
        throw new ConnectorError(
          "CONNECTOR_UPSTREAM_ERROR",
          502,
          "GitHub API returned an unexpected empty JSON body.",
          { secretToScrub: token },
        );
      }

      let parsed: T;
      try {
        parsed = JSON.parse(rawText) as T;
      } catch {
        throw new ConnectorError(
          "CONNECTOR_UPSTREAM_ERROR",
          502,
          "GitHub API returned malformed JSON.",
          { secretToScrub: token },
        );
      }

      return {
        status: response.status,
        headers: response.headers,
        data: parsed,
      };
    }

    throw new ConnectorError(
      "CONNECTOR_UPSTREAM_ERROR",
      502,
      "GitHub API exceeded redirect limit.",
      { secretToScrub: token },
    );
  }

  private throwMappedHttpError(
    response: Response,
    rawBody: string,
    token: string,
  ): never {
    let upstreamMessage = "";
    try {
      const parsed = JSON.parse(rawBody) as {
        readonly message?: unknown;
        readonly errors?: readonly { readonly message?: unknown }[];
      };
      if (typeof parsed?.message === "string") {
        upstreamMessage = parsed.message;
      }
      if (Array.isArray(parsed?.errors)) {
        const details = parsed.errors
          .map((e) => (typeof e?.message === "string" ? e.message : ""))
          .filter((m) => m.length > 0)
          .join("; ");
        if (details) {
          upstreamMessage = upstreamMessage
            ? `${upstreamMessage} (${details})`
            : details;
        }
      }
    } catch {
      upstreamMessage = "";
    }

    const rateInfo = parseRateLimitHeaders(response.headers);
    const status = response.status;

    if (status === 401) {
      throw new ConnectorError(
        "CONNECTOR_AUTH_INVALID",
        401,
        upstreamMessage
          ? `GitHub authentication failed: ${upstreamMessage}`
          : "GitHub authentication failed. Verify or reconnect your Personal Access Token.",
        { secretToScrub: token },
      );
    }

    if (
      status === 429 ||
      (status === 403 &&
        (rateInfo.isRateLimitedHeader ||
          /rate limit|secondary rate|abuse detection/i.test(upstreamMessage)))
    ) {
      throw new ConnectorError(
        "CONNECTOR_RATE_LIMITED",
        429,
        upstreamMessage
          ? `GitHub API rate limit exceeded: ${upstreamMessage}`
          : "GitHub API rate limit exceeded. Please retry shortly.",
        {
          secretToScrub: token,
          retryAfterSeconds: rateInfo.retryAfterSeconds,
          rateLimitResetAt: rateInfo.rateLimitResetAt,
        },
      );
    }

    if (status === 403) {
      throw new ConnectorError(
        "CONNECTOR_FORBIDDEN",
        403,
        upstreamMessage
          ? `GitHub access forbidden: ${upstreamMessage}`
          : "GitHub token lacks permission for this repository operation.",
        { secretToScrub: token },
      );
    }

    if (status === 404) {
      throw new ConnectorError(
        "CONNECTOR_NOT_FOUND",
        404,
        upstreamMessage
          ? `GitHub resource not found: ${upstreamMessage}`
          : "Requested GitHub repository, branch, or file was not found.",
        { secretToScrub: token },
      );
    }

    if (status === 409) {
      throw new ConnectorError(
        "CONNECTOR_CONFLICT",
        409,
        upstreamMessage
          ? `GitHub conflict: ${upstreamMessage}`
          : "GitHub reported a repository state conflict.",
        { secretToScrub: token },
      );
    }

    if (status === 413) {
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        "GitHub payload exceeds the allowed size limit.",
        { secretToScrub: token },
      );
    }

    if (status === 422) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        422,
        upstreamMessage
          ? `GitHub validation rejected request: ${upstreamMessage}`
          : "GitHub rejected the request payload (422).",
        { secretToScrub: token },
      );
    }

    throw new ConnectorError(
      "CONNECTOR_UPSTREAM_ERROR",
      status >= 500 && status < 600 ? 502 : status,
      upstreamMessage
        ? `GitHub API error (${status}): ${upstreamMessage}`
        : `GitHub API returned unexpected status ${status}.`,
      { secretToScrub: token },
    );
  }

  /**
   * Verifies the authenticated GitHub user account and returns non-secret
   * account identity metadata and OAuth/PAT scopes.
   */
  async verifyAuthenticatedAccount(
    ctx: ConnectorExecutionContext,
  ): Promise<ConnectorAccountIdentity> {
    const { data, headers } = await this.requestJson<GitHubUserPayload>(ctx, {
      pathname: "/user",
    });

    if (typeof data?.login !== "string" || data.login.trim().length === 0) {
      throw new ConnectorError(
        "CONNECTOR_UPSTREAM_ERROR",
        502,
        "GitHub /user response did not include a valid login.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const rawScopes = headers.get("x-oauth-scopes") ?? "";
    const scopes = rawScopes
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    return {
      provider: "github",
      accountLogin: data.login.trim(),
      accountAvatarUrl:
        typeof data.avatar_url === "string" ? data.avatar_url : null,
      scopes,
    };
  }

  async listRepositories(
    ctx: ConnectorExecutionContext,
    options?: ListRepositoriesOptions,
  ): Promise<ListRepositoriesResult> {
    const parsedOptions = listRepositoriesOptionsSchema.safeParse(options ?? {});
    if (!parsedOptions.success) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        parsedOptions.error.issues[0]?.message ?? "Invalid repository list options.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const { page, perPage, query, visibility, sort } = parsedOptions.data;
    const { data, headers } = await this.requestJson<unknown>(ctx, {
      pathname: "/user/repos",
      query: {
        page,
        per_page: perPage,
        sort,
        visibility,
      },
    });

    if (!Array.isArray(data)) {
      throw new ConnectorError(
        "CONNECTOR_UPSTREAM_ERROR",
        502,
        "GitHub /user/repos returned an unexpected payload shape.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const needle = query?.toLowerCase();
    const repositories: ConnectorRepository[] = [];

    for (const item of data as GitHubRepoPayload[]) {
      const mapped = toConnectorRepository(item);
      if (!mapped) continue;

      if (
        needle &&
        !mapped.fullName.toLowerCase().includes(needle) &&
        !(mapped.description?.toLowerCase().includes(needle) ?? false)
      ) {
        continue;
      }

      repositories.push(mapped);
    }

    const hasMore =
      hasLinkRelNext(headers.get("link")) || data.length === perPage;

    return {
      repositories,
      hasMore,
      nextPage: hasMore ? page + 1 : null,
    };
  }

  private async resolveDefaultBranch(
    ctx: ConnectorExecutionContext,
    owner: string,
    repo: string,
  ): Promise<string> {
    const { data } = await this.requestJson<GitHubRepoPayload>(ctx, {
      pathname: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    });

    if (
      typeof data?.default_branch !== "string" ||
      data.default_branch.trim().length === 0
    ) {
      throw new ConnectorError(
        "CONNECTOR_UPSTREAM_ERROR",
        502,
        "Unable to resolve repository default branch from GitHub.",
        { secretToScrub: ctx.accessToken },
      );
    }

    return data.default_branch.trim();
  }

  async listTree(
    ctx: ConnectorExecutionContext,
    input: ListTreeInput,
  ): Promise<ListTreeResult> {
    const parsed = listTreeInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        parsed.error.issues[0]?.message ?? "Invalid listTree input.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const { owner, repo, path: dirPrefix, recursive } = parsed.data;
    const effectiveCap = Math.min(
      parsed.data.maxEntries ?? TREE_MAX_ENTRIES,
      TREE_MAX_ENTRIES,
    );
    const ref =
      parsed.data.ref ?? (await this.resolveDefaultBranch(ctx, owner, repo));

    const { data } = await this.requestJson<GitHubTreeResponsePayload>(ctx, {
      pathname: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(ref)}`,
      query: recursive ? { recursive: 1 } : undefined,
      maxResponseBytes: TREE_MAX_RESPONSE_BYTES,
    });

    if (typeof data?.sha !== "string" || !Array.isArray(data?.tree)) {
      throw new ConnectorError(
        "CONNECTOR_UPSTREAM_ERROR",
        502,
        "GitHub git/trees response had an invalid shape.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const filtered: ConnectorTreeEntry[] = [];
    for (const rawItem of data.tree as GitHubTreeItemPayload[]) {
      if (typeof rawItem?.path !== "string" || typeof rawItem?.sha !== "string") {
        continue;
      }
      const itemPath = rawItem.path;

      if (shouldIgnoreRepositoryPath(itemPath)) {
        continue;
      }

      if (
        dirPrefix &&
        dirPrefix.length > 0 &&
        itemPath !== dirPrefix &&
        !itemPath.startsWith(`${dirPrefix}/`)
      ) {
        continue;
      }

      const mode = typeof rawItem.mode === "string" ? rawItem.mode : undefined;
      let entryType: ConnectorTreeEntryType = "file";
      if (mode === "120000") {
        entryType = "symlink";
      } else if (rawItem.type === "tree" || mode === "040000") {
        entryType = "directory";
      } else if (rawItem.type === "commit" || mode === "160000") {
        entryType = "submodule";
      }

      filtered.push({
        path: itemPath,
        type: entryType,
        sizeBytes:
          typeof rawItem.size === "number" && Number.isFinite(rawItem.size)
            ? rawItem.size
            : null,
        sha: rawItem.sha,
        mode,
      });
    }

    const exceededCap = filtered.length > effectiveCap;
    const upstreamTruncated = Boolean(data.truncated);
    const truncated = exceededCap || upstreamTruncated;
    const entries = exceededCap ? filtered.slice(0, effectiveCap) : filtered;

    let truncationNotice: string | null = null;
    if (exceededCap) {
      truncationNotice = `Repository tree truncated to ${effectiveCap} entries (${filtered.length} clean paths found; hard cap is TREE_MAX_ENTRIES = ${TREE_MAX_ENTRIES}). Filter by directory path or use searchCode.`;
    } else if (upstreamTruncated) {
      truncationNotice = `Repository tree was truncated upstream by GitHub; showing ${entries.length} clean paths (hard cap is TREE_MAX_ENTRIES = ${TREE_MAX_ENTRIES}).`;
    }

    return {
      owner,
      repo,
      ref,
      treeSha: data.sha,
      entries,
      truncated,
      truncationNotice,
    };
  }

  async readFile(
    ctx: ConnectorExecutionContext,
    input: ReadFileInput,
  ): Promise<ReadFileResult> {
    const parsed = readFileInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        parsed.error.issues[0]?.message ?? "Invalid readFile input.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const { owner, repo, path, startLine, endLine } = parsed.data;
    if (isSensitiveSecretPath(path)) {
      throw new ConnectorError("CONNECTOR_FORBIDDEN", 403, SENSITIVE_SECRET_READ_MESSAGE, {
        secretToScrub: ctx.accessToken,
      });
    }
    const effectiveMaxBytes = Math.min(
      parsed.data.maxBytes ?? FILE_READ_MAX_BYTES,
      FILE_READ_MAX_BYTES,
    );
    const ref =
      parsed.data.ref ?? (await this.resolveDefaultBranch(ctx, owner, repo));

    const { data } = await this.requestJson<
      GitHubContentFilePayload | readonly unknown[]
    >(ctx, {
      pathname: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodePathSegments(path)}`,
      query: { ref },
      maxResponseBytes: FILE_READ_MAX_RESPONSE_BYTES,
    });

    if (Array.isArray(data) || typeof data !== "object" || data === null) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        `Path '${path}' resolves to a directory rather than a regular file.`,
        { secretToScrub: ctx.accessToken },
      );
    }

    const filePayload = data as GitHubContentFilePayload;
    if (filePayload.type !== "file") {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        `Unsupported file entry type '${String(filePayload.type ?? "unknown")}' for '${path}'.`,
        { secretToScrub: ctx.accessToken },
      );
    }

    if (
      typeof filePayload.size === "number" &&
      filePayload.size > effectiveMaxBytes
    ) {
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        `File '${path}' (${filePayload.size} bytes) exceeds the 64 KiB read limit (${effectiveMaxBytes} bytes).`,
        { secretToScrub: ctx.accessToken },
      );
    }

    let decodedBytes: Uint8Array;
    if (filePayload.size === 0 && !filePayload.content) {
      decodedBytes = new Uint8Array(0);
    } else if (
      filePayload.encoding === "base64" &&
      typeof filePayload.content === "string"
    ) {
      const normalizedBase64 = filePayload.content.replace(/\s+/g, "");
      decodedBytes = new Uint8Array(Buffer.from(normalizedBase64, "base64"));
    } else {
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        `GitHub did not return inline Base64 content for '${path}' (file exceeds 64 KiB limit or is unsupported).`,
        { secretToScrub: ctx.accessToken },
      );
    }

    if (decodedBytes.byteLength > effectiveMaxBytes) {
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        `Decoded file '${path}' (${decodedBytes.byteLength} bytes) exceeds the 64 KiB read limit (${effectiveMaxBytes} bytes).`,
        { secretToScrub: ctx.accessToken },
      );
    }

    const decodedText = decodeUtf8TextOrRejectBinary(decodedBytes, path);
    const sliced = formatLineNumberedSlice(decodedText, startLine, endLine);

    return {
      owner,
      repo,
      path,
      ref,
      sha: typeof filePayload.sha === "string" ? filePayload.sha : "",
      sizeBytes: decodedBytes.byteLength,
      encoding: "utf-8",
      content: sliced.content,
      startLine: sliced.startLine,
      endLine: sliced.endLine,
      totalLines: sliced.totalLines,
      htmlUrl:
        typeof filePayload.html_url === "string"
          ? filePayload.html_url
          : undefined,
    };
  }

  async searchCode(
    ctx: ConnectorExecutionContext,
    input: SearchCodeInput,
  ): Promise<SearchCodeResult> {
    const parsed = searchCodeInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        parsed.error.issues[0]?.message ?? "Invalid searchCode input.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const { owner, repo, pathPrefix, language, limit } = parsed.data;
    const cleanTerms = sanitizeSearchTermsForScopedRepo(parsed.data.query);

    const queryParts = [cleanTerms, `repo:${owner}/${repo}`];
    if (pathPrefix && pathPrefix.length > 0) {
      queryParts.push(`path:${pathPrefix}`);
    }
    if (language) {
      queryParts.push(`language:${language}`);
    }

    const { data } = await this.requestJson<GitHubSearchCodeResponsePayload>(
      ctx,
      {
        pathname: "/search/code",
        query: {
          q: queryParts.join(" "),
          per_page: limit,
        },
        accept: "application/vnd.github.text-match+json",
      },
    );

    const rawItems = Array.isArray(data?.items) ? data.items : [];
    const expectedFullName = `${owner}/${repo}`.toLowerCase();
    const hits: ConnectorCodeSearchHit[] = [];

    for (const rawItem of rawItems as {
      readonly path?: unknown;
      readonly sha?: unknown;
      readonly html_url?: unknown;
      readonly repository?: { readonly full_name?: unknown } | null;
      readonly text_matches?: readonly { readonly fragment?: unknown }[];
    }[]) {
      if (typeof rawItem?.path !== "string" || typeof rawItem?.sha !== "string") {
        continue;
      }

      // Enforce repository scope even on upstream results
      if (
        typeof rawItem.repository?.full_name === "string" &&
        rawItem.repository.full_name.toLowerCase() !== expectedFullName
      ) {
        continue;
      }

      if (!validateRepoRelativePath(rawItem.path).valid) {
        continue;
      }

      // Never surface fragments of secret-bearing files.
      if (isSensitiveSecretPath(rawItem.path)) {
        continue;
      }

      const rawMatches = Array.isArray(rawItem.text_matches)
        ? rawItem.text_matches
        : [];
      const fragments: string[] = [];
      for (const match of rawMatches) {
        if (typeof match?.fragment === "string") {
          const formatted = truncateSearchFragment(match.fragment);
          if (formatted.length > 0) {
            fragments.push(formatted);
          }
        }
        if (fragments.length >= SEARCH_MAX_FRAGMENTS_PER_HIT) {
          break;
        }
      }

      hits.push({
        owner,
        repo,
        path: rawItem.path,
        sha: rawItem.sha,
        htmlUrl:
          typeof rawItem.html_url === "string" ? rawItem.html_url : undefined,
        fragments,
      });

      if (hits.length >= limit) {
        break;
      }
    }

    return {
      hits,
      totalCount:
        typeof data?.total_count === "number" &&
        Number.isFinite(data.total_count)
          ? data.total_count
          : hits.length,
      incompleteResults: Boolean(data?.incomplete_results),
    };
  }

  /**
   * Fetches repository metadata, verifying that the connected credential can
   * access `owner/repo` (GitHub answers `404` for inaccessible private repos).
   */
  async getRepository(
    ctx: ConnectorExecutionContext,
    input: { readonly owner: string; readonly repo: string },
  ): Promise<ConnectorRepository> {
    const parsed = githubRepoIdentifierObjectSchema.safeParse(input);
    if (!parsed.success) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        parsed.error.issues[0]?.message ?? "Invalid repository identifier.",
        { secretToScrub: ctx.accessToken },
      );
    }
    const { owner, repo } = parsed.data;
    const { data } = await this.requestJson<GitHubRepoPayload>(ctx, {
      pathname: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    });
    const mapped = toConnectorRepository(data);
    if (!mapped) {
      throw new ConnectorError(
        "CONNECTOR_UPSTREAM_ERROR",
        502,
        "GitHub repository response had an invalid shape.",
        { secretToScrub: ctx.accessToken },
      );
    }
    return mapped;
  }

  /**
   * Lists up to `limit` (max 100) branches of `owner/repo` using the
   * connected credential.
   */
  async listBranches(
    ctx: ConnectorExecutionContext,
    input: {
      readonly owner: string;
      readonly repo: string;
      readonly limit?: number;
    },
  ): Promise<ListBranchesResult> {
    const parsed = githubRepoIdentifierObjectSchema.safeParse({
      owner: input?.owner,
      repo: input?.repo,
    });
    if (!parsed.success) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        parsed.error.issues[0]?.message ?? "Invalid repository identifier.",
        { secretToScrub: ctx.accessToken },
      );
    }
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? 100), 1), 100);
    const { owner, repo } = parsed.data;
    const { data, headers } = await this.requestJson<unknown>(ctx, {
      pathname: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
      query: { per_page: limit },
    });

    if (!Array.isArray(data)) {
      throw new ConnectorError(
        "CONNECTOR_UPSTREAM_ERROR",
        502,
        "GitHub branches response had an invalid shape.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const branches: ConnectorBranch[] = [];
    for (const raw of data as {
      readonly name?: unknown;
      readonly protected?: unknown;
      readonly commit?: { readonly sha?: unknown } | null;
    }[]) {
      if (typeof raw?.name !== "string" || !isValidGitBranchName(raw.name)) {
        continue;
      }
      branches.push({
        name: raw.name,
        sha: typeof raw.commit?.sha === "string" ? raw.commit.sha : null,
        isProtected: raw.protected === true,
      });
      if (branches.length >= limit) break;
    }

    return {
      branches,
      hasMore: hasLinkRelNext(headers.get("link")),
    };
  }

  /**
   * Resolves the exact head commit SHA of `refs/heads/<branch>`, or `null`
   * when the branch does not exist.
   */
  async getBranchHeadSha(
    ctx: ConnectorExecutionContext,
    input: {
      readonly owner: string;
      readonly repo: string;
      readonly branch: string;
    },
  ): Promise<string | null> {
    const repoCheck = githubRepoIdentifierObjectSchema.safeParse({
      owner: input?.owner,
      repo: input?.repo,
    });
    const branchCheck = githubBranchNameSchema.safeParse(input?.branch);
    if (
      !repoCheck.success ||
      !branchCheck.success ||
      branchCheck.data !== input.branch
    ) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        "Invalid repository or branch identifier.",
        { secretToScrub: ctx.accessToken },
      );
    }
    const sha = await this.getBranchRefShaOrNull(
      ctx,
      encodeURIComponent(repoCheck.data.owner),
      encodeURIComponent(repoCheck.data.repo),
      encodePathSegments(branchCheck.data),
    );
    return sha ? sha.toLowerCase() : null;
  }

  /**
   * Reads the exact (un-numbered, un-normalized) UTF-8 text of a file at `ref`
   * for diff generation. Returns `null` when the file does not exist.
   * Rejects directories, binary content, and files above `maxBytes`
   * (default and hard cap: `MAX_PROPOSAL_FILE_BYTES`).
   */
  async readRawTextFile(
    ctx: ConnectorExecutionContext,
    input: {
      readonly owner: string;
      readonly repo: string;
      readonly path: string;
      readonly ref: string;
      readonly maxBytes?: number;
    },
  ): Promise<RawTextFileResult | null> {
    const repoCheck = githubRepoIdentifierObjectSchema.safeParse({
      owner: input?.owner,
      repo: input?.repo,
    });
    const refCheck = githubRefSchema.safeParse(input?.ref);
    const pathCheck = validateRepoRelativePath(
      typeof input?.path === "string" ? input.path : "",
    );
    if (!repoCheck.success || !refCheck.success || !pathCheck.valid) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        pathCheck.valid ? "Invalid repository or ref." : pathCheck.reason,
        { secretToScrub: ctx.accessToken },
      );
    }
    const maxBytes = Math.min(
      Math.max(Math.trunc(input.maxBytes ?? MAX_PROPOSAL_FILE_BYTES), 1),
      MAX_PROPOSAL_FILE_BYTES,
    );
    const { owner, repo } = repoCheck.data;

    let data: GitHubContentFilePayload | readonly unknown[];
    try {
      const response = await this.requestJson<
        GitHubContentFilePayload | readonly unknown[]
      >(ctx, {
        pathname: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodePathSegments(input.path)}`,
        query: { ref: refCheck.data },
        maxResponseBytes: RAW_FILE_READ_MAX_RESPONSE_BYTES,
      });
      data = response.data;
    } catch (error) {
      if (isConnectorError(error) && error.statusCode === 404) {
        return null;
      }
      throw error;
    }

    if (Array.isArray(data) || typeof data !== "object" || data === null) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        `Path '${input.path}' resolves to a directory rather than a regular file.`,
        { secretToScrub: ctx.accessToken },
      );
    }
    const filePayload = data as GitHubContentFilePayload;
    if (filePayload.type !== "file") {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        `Path '${input.path}' is not a regular file.`,
        { secretToScrub: ctx.accessToken },
      );
    }
    if (typeof filePayload.size === "number" && filePayload.size > maxBytes) {
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        `File '${input.path}' (${filePayload.size} bytes) exceeds the ${maxBytes}-byte edit limit.`,
        { secretToScrub: ctx.accessToken },
      );
    }

    let bytes: Uint8Array;
    if (filePayload.size === 0 && !filePayload.content) {
      bytes = new Uint8Array(0);
    } else if (
      filePayload.encoding === "base64" &&
      typeof filePayload.content === "string"
    ) {
      bytes = new Uint8Array(
        Buffer.from(filePayload.content.replace(/\s+/g, ""), "base64"),
      );
    } else {
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        `GitHub did not return inline content for '${input.path}'.`,
        { secretToScrub: ctx.accessToken },
      );
    }
    if (bytes.byteLength > maxBytes) {
      throw new ConnectorError(
        "CONNECTOR_PAYLOAD_TOO_LARGE",
        413,
        `File '${input.path}' exceeds the ${maxBytes}-byte edit limit.`,
        { secretToScrub: ctx.accessToken },
      );
    }

    return {
      path: input.path,
      sha: typeof filePayload.sha === "string" ? filePayload.sha : "",
      sizeBytes: bytes.byteLength,
      content: decodeUtf8TextOrRejectBinary(bytes, input.path),
    };
  }

  /**
   * Executes an explicitly user-approved edit proposal via GitHub Git Data API + Pulls API:
   * - Reachable ONLY when `input.approval.proposalStatus === "applying"` with a verified user ID.
   * - Never commits directly to `main`, `master`, or `baseBranch`.
   * - Revalidates all approved fields immediately before writing without mutating paths/contents/repo.
   * - Creates deterministic branch `photon-ai/<slug>-<shortid>` from `baseSha`.
   * - Safely reconciles pre-existing branch refs, commits, and Pull Requests across retries or lost responses.
   */
  async applyEditProposal(
    ctx: ConnectorExecutionContext,
    input: ApplyProposalInput,
  ): Promise<ApplyProposalResult> {
    // 1. Explicit server-side approval workflow gate (checked before all network calls)
    if (
      !input ||
      typeof input !== "object" ||
      !input.approval ||
      input.approval.proposalStatus !== "applying" ||
      typeof input.approval.approvedByUserId !== "string" ||
      input.approval.approvedByUserId.trim().length === 0
    ) {
      throw new ConnectorError(
        "CONNECTOR_FORBIDDEN",
        403,
        "applyEditProposal is restricted to explicit server-side approval workflows in 'applying' status.",
        { secretToScrub: ctx?.accessToken },
      );
    }

    // 2. Explicit refusal to target `main`, `master`, or `baseBranch`
    if (typeof input.targetBranch === "string") {
      if (isProtectedBranchName(input.targetBranch)) {
        throw new ConnectorError(
          "CONNECTOR_VALIDATION_ERROR",
          400,
          "Refusing to commit directly to protected branch 'main' or 'master'.",
          { secretToScrub: ctx.accessToken },
        );
      }
      if (
        typeof input.baseBranch === "string" &&
        input.targetBranch.trim().toLowerCase() ===
          input.baseBranch.trim().toLowerCase()
      ) {
        throw new ConnectorError(
          "CONNECTOR_VALIDATION_ERROR",
          400,
          "Refusing to commit directly to baseBranch.",
          { secretToScrub: ctx.accessToken },
        );
      }
    }

    // 3. Full pre-write revalidation (guarantees zero silent mutation of approved repo, paths, or contents)
    const parsed = applyEditProposalInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        parsed.error.issues[0]?.message ??
          "Approved proposal failed pre-write validation.",
        { secretToScrub: ctx.accessToken },
      );
    }

    const validated = parsed.data;
    const {
      proposalId,
      owner,
      repo,
      baseBranch,
      baseSha,
      title,
      description,
      idempotencyKey,
    } = validated;

    // Verify byte-for-byte fidelity with caller's approved files/repo (no silent alterations)
    if (
      owner !== input.owner ||
      repo !== input.repo ||
      baseBranch !== input.baseBranch ||
      validated.files.length !== input.files.length
    ) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        "Approved proposal repository metadata did not match canonical form.",
        { secretToScrub: ctx.accessToken },
      );
    }
    for (let i = 0; i < input.files.length; i += 1) {
      const originalFile = input.files[i];
      const checkedFile = validated.files[i];
      if (
        !originalFile ||
        !checkedFile ||
        originalFile.path !== checkedFile.path ||
        originalFile.action !== checkedFile.action ||
        (originalFile.action !== "delete" &&
          originalFile.content !== checkedFile.content)
      ) {
        throw new ConnectorError(
          "CONNECTOR_VALIDATION_ERROR",
          400,
          "Approved proposal file paths or contents must not be altered.",
          { secretToScrub: ctx.accessToken },
        );
      }
    }

    const targetBranch =
      validated.targetBranch ??
      buildDeterministicProposalBranch({
        title,
        idempotencyKey,
      });

    if (
      isProtectedBranchName(targetBranch) ||
      targetBranch.toLowerCase() === baseBranch.toLowerCase() ||
      !proposalTargetBranchSchema.safeParse(targetBranch).success
    ) {
      throw new ConnectorError(
        "CONNECTOR_VALIDATION_ERROR",
        400,
        `Refusing unsafe target branch '${targetBranch}'.`,
        { secretToScrub: ctx.accessToken },
      );
    }

    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(repo);
    const encodedBranchSegments = encodePathSegments(targetBranch);

    // 4. Reconcile or create deterministic branch ref from approved `baseSha`
    let existingRefSha = await this.getBranchRefShaOrNull(
      ctx,
      encodedOwner,
      encodedRepo,
      encodedBranchSegments,
    );

    // 4a. When a new commit will be needed, resolve the base tree and the
    //     existing entry modes BEFORE any write, so symlinks/submodules are
    //     refused without creating a branch and executable bits are preserved.
    let baseTreeSha = "";
    let treeEntries: ProposalTreeEntry[] = [];
    if (
      existingRefSha === null ||
      existingRefSha.toLowerCase() === baseSha.toLowerCase()
    ) {
      baseTreeSha = await this.getCommitTreeSha(
        ctx,
        encodedOwner,
        encodedRepo,
        baseSha,
      );
      const baseEntries = await this.resolveBaseTreeEntries(
        ctx,
        encodedOwner,
        encodedRepo,
        baseTreeSha,
        input.files.map((file) => file.path),
      );
      treeEntries = buildProposalTreeEntries(
        input.files,
        baseEntries,
        ctx.accessToken,
      );
    }

    if (existingRefSha === null) {
      try {
        const createdRef = await this.requestJson<GitHubRefResponsePayload>(
          ctx,
          {
            method: "POST",
            pathname: `/repos/${encodedOwner}/${encodedRepo}/git/refs`,
            body: {
              ref: `refs/heads/${targetBranch}`,
              sha: baseSha,
            },
          },
        );
        existingRefSha =
          typeof createdRef.data?.object?.sha === "string"
            ? createdRef.data.object.sha.toLowerCase()
            : baseSha;
      } catch (error) {
        if (isConnectorError(error) && error.statusCode === 422) {
          // Concurrent retry / lost HTTP response may have just created the ref
          existingRefSha = await this.getBranchRefShaOrNull(
            ctx,
            encodedOwner,
            encodedRepo,
            encodedBranchSegments,
          );
          if (existingRefSha === null) {
            throw error;
          }
        } else {
          throw error;
        }
      }
    }

    let commitSha: string | null = null;
    if (existingRefSha.toLowerCase() !== baseSha.toLowerCase()) {
      const reconciled = await this.verifyExistingProposalCommit(
        ctx,
        encodedOwner,
        encodedRepo,
        existingRefSha,
        baseSha,
        idempotencyKey,
      );
      if (!reconciled) {
        throw new ConnectorError(
          "CONNECTOR_CONFLICT",
          409,
          `Target branch '${targetBranch}' already exists at an unrelated commit.`,
          { secretToScrub: ctx.accessToken },
        );
      }
      commitSha = existingRefSha;
    }

    // 5. Build Git tree & commit via Git Data API and fast-forward branch ref (if not already reconciled)
    if (commitSha === null) {
      if (!baseTreeSha || treeEntries.length !== input.files.length) {
        // The ref moved between the read above and now; never write blindly.
        throw new ConnectorError(
          "CONNECTOR_CONFLICT",
          409,
          `Target branch '${targetBranch}' changed during apply. Retry the approval.`,
          { secretToScrub: ctx.accessToken },
        );
      }

      const createdTree = await this.requestJson<{ readonly sha?: unknown }>(
        ctx,
        {
          method: "POST",
          pathname: `/repos/${encodedOwner}/${encodedRepo}/git/trees`,
          body: {
            base_tree: baseTreeSha,
            tree: treeEntries,
          },
        },
      );

      if (
        typeof createdTree.data?.sha !== "string" ||
        createdTree.data.sha.length === 0
      ) {
        throw new ConnectorError(
          "CONNECTOR_UPSTREAM_ERROR",
          502,
          "GitHub git/trees creation did not return a tree SHA.",
          { secretToScrub: ctx.accessToken },
        );
      }

      const commitMessage = buildProposalCommitMessage({
        title,
        description,
        proposalId,
        idempotencyKey,
      });

      const createdCommit =
        await this.requestJson<GitHubCommitResponsePayload>(ctx, {
          method: "POST",
          pathname: `/repos/${encodedOwner}/${encodedRepo}/git/commits`,
          body: {
            message: commitMessage,
            tree: createdCommitTreeSha(createdTree.data.sha),
            parents: [baseSha],
          },
        });

      if (
        typeof createdCommit.data?.sha !== "string" ||
        createdCommit.data.sha.length === 0
      ) {
        throw new ConnectorError(
          "CONNECTOR_UPSTREAM_ERROR",
          502,
          "GitHub git/commits creation did not return a commit SHA.",
          { secretToScrub: ctx.accessToken },
        );
      }

      const candidateCommitSha = createdCommit.data.sha;

      try {
        await this.requestJson<GitHubRefResponsePayload>(ctx, {
          method: "PATCH",
          pathname: `/repos/${encodedOwner}/${encodedRepo}/git/refs/heads/${encodedBranchSegments}`,
          body: {
            sha: candidateCommitSha,
            force: false,
          },
        });
        commitSha = candidateCommitSha;
      } catch (error) {
        if (isConnectorError(error) && error.statusCode === 422) {
          // Check whether a concurrent retry already advanced the ref to an identical idempotent commit
          const currentHead = await this.getBranchRefShaOrNull(
            ctx,
            encodedOwner,
            encodedRepo,
            encodedBranchSegments,
          );
          if (
            currentHead &&
            (await this.verifyExistingProposalCommit(
              ctx,
              encodedOwner,
              encodedRepo,
              currentHead,
              baseSha,
              idempotencyKey,
            ))
          ) {
            commitSha = currentHead;
          } else {
            throw new ConnectorError(
              "CONNECTOR_CONFLICT",
              409,
              `Failed to fast-forward branch '${targetBranch}' without force push.`,
              { secretToScrub: ctx.accessToken },
            );
          }
        } else {
          throw error;
        }
      }
    }

    // 6. Reconcile existing Pull Request or open a new Pull Request against `baseBranch`
    const existingOpenPr = await this.findExistingPullRequest(
      ctx,
      encodedOwner,
      encodedRepo,
      owner,
      targetBranch,
      baseBranch,
      "open",
    );
    if (existingOpenPr) {
      return {
        commitSha,
        targetBranch,
        prNumber: existingOpenPr.prNumber,
        prUrl: existingOpenPr.prUrl,
      };
    }

    try {
      const createdPr = await this.requestJson<GitHubPullRequestPayload>(ctx, {
        method: "POST",
        pathname: `/repos/${encodedOwner}/${encodedRepo}/pulls`,
        body: {
          title,
          body: buildPullRequestBody(description),
          head: targetBranch,
          base: baseBranch,
        },
      });

      return {
        commitSha,
        targetBranch,
        prNumber:
          typeof createdPr.data?.number === "number"
            ? createdPr.data.number
            : null,
        prUrl:
          typeof createdPr.data?.html_url === "string"
            ? createdPr.data.html_url
            : null,
      };
    } catch (error) {
      if (isConnectorError(error) && error.statusCode === 422) {
        // Reconcile if PR was created right before a lost HTTP response or already exists in `state=all`
        const reconciledPr = await this.findExistingPullRequest(
          ctx,
          encodedOwner,
          encodedRepo,
          owner,
          targetBranch,
          baseBranch,
          "all",
        );
        if (reconciledPr) {
          return {
            commitSha,
            targetBranch,
            prNumber: reconciledPr.prNumber,
            prUrl: reconciledPr.prUrl,
          };
        }
      }
      throw error;
    }
  }

  private async getCommitTreeSha(
    ctx: ConnectorExecutionContext,
    encodedOwner: string,
    encodedRepo: string,
    commitSha: string,
  ): Promise<string> {
    const baseCommitResp = await this.requestJson<GitHubCommitResponsePayload>(
      ctx,
      {
        pathname: `/repos/${encodedOwner}/${encodedRepo}/git/commits/${encodeURIComponent(commitSha)}`,
      },
    );
    const treeSha =
      typeof baseCommitResp.data?.tree?.sha === "string"
        ? baseCommitResp.data.tree.sha
        : "";
    if (!treeSha) {
      throw new ConnectorError(
        "CONNECTOR_UPSTREAM_ERROR",
        502,
        "GitHub base commit response did not include a valid tree SHA.",
        { secretToScrub: ctx.accessToken },
      );
    }
    return treeSha;
  }

  private async fetchTreeListing(
    ctx: ConnectorExecutionContext,
    encodedOwner: string,
    encodedRepo: string,
    treeSha: string,
    recursive: boolean,
  ): Promise<{
    readonly entries: readonly (BaseTreeEntryInfo & {
      readonly path: string;
      readonly sha: string;
    })[];
    readonly truncated: boolean;
  }> {
    const { data } = await this.requestJson<GitHubTreeResponsePayload>(ctx, {
      pathname: `/repos/${encodedOwner}/${encodedRepo}/git/trees/${encodeURIComponent(treeSha)}`,
      query: recursive ? { recursive: 1 } : undefined,
      maxResponseBytes: TREE_MAX_RESPONSE_BYTES,
    });
    if (!Array.isArray(data?.tree)) {
      throw new ConnectorError(
        "CONNECTOR_UPSTREAM_ERROR",
        502,
        "GitHub git/trees response had an invalid shape.",
        { secretToScrub: ctx.accessToken },
      );
    }
    const entries: (BaseTreeEntryInfo & { path: string; sha: string })[] = [];
    for (const raw of data.tree as GitHubTreeItemPayload[]) {
      if (typeof raw?.path !== "string") continue;
      entries.push({
        path: raw.path,
        mode: typeof raw.mode === "string" ? raw.mode : "",
        type: typeof raw.type === "string" ? raw.type : "",
        sha: typeof raw.sha === "string" ? raw.sha : "",
      });
    }
    return { entries, truncated: Boolean(data.truncated) };
  }

  /**
   * Resolves the base-tree entry (mode/type) of every proposal path and each
   * of its ancestor directories. Uses one recursive listing when GitHub returns
   * it complete, otherwise walks only the needed directories (cached).
   */
  private async resolveBaseTreeEntries(
    ctx: ConnectorExecutionContext,
    encodedOwner: string,
    encodedRepo: string,
    baseTreeSha: string,
    paths: readonly string[],
  ): Promise<ReadonlyMap<string, BaseTreeEntryInfo>> {
    const wanted = new Set<string>();
    for (const filePath of paths) {
      const segments = filePath.split("/");
      for (let i = 1; i <= segments.length; i += 1) {
        wanted.add(segments.slice(0, i).join("/"));
      }
    }

    const resolved = new Map<string, BaseTreeEntryInfo>();
    let full: Awaited<ReturnType<GitHubConnectorClient["fetchTreeListing"]>> | null = null;
    try {
      full = await this.fetchTreeListing(ctx, encodedOwner, encodedRepo, baseTreeSha, true);
    } catch (error) {
      if (!(isConnectorError(error) && error.code === "CONNECTOR_PAYLOAD_TOO_LARGE")) {
        throw error;
      }
    }
    if (full && !full.truncated) {
      for (const entry of full.entries) {
        if (wanted.has(entry.path)) {
          resolved.set(entry.path, { mode: entry.mode, type: entry.type });
        }
      }
      return resolved;
    }

    const listingCache = new Map<
      string,
      Awaited<ReturnType<GitHubConnectorClient["fetchTreeListing"]>>["entries"]
    >();
    const listDirectory = async (treeSha: string) => {
      const cached = listingCache.get(treeSha);
      if (cached) return cached;
      const listing = await this.fetchTreeListing(ctx, encodedOwner, encodedRepo, treeSha, false);
      if (listing.truncated) {
        throw new ConnectorError(
          "CONNECTOR_PAYLOAD_TOO_LARGE",
          413,
          "A repository directory is too large to update safely.",
          { secretToScrub: ctx.accessToken },
        );
      }
      listingCache.set(treeSha, listing.entries);
      return listing.entries;
    };

    for (const filePath of paths) {
      const segments = filePath.split("/");
      let treeSha = baseTreeSha;
      for (let i = 0; i < segments.length; i += 1) {
        const entries = await listDirectory(treeSha);
        const entry = entries.find((e) => e.path === segments[i]);
        if (!entry) break;
        const fullPath = segments.slice(0, i + 1).join("/");
        resolved.set(fullPath, { mode: entry.mode, type: entry.type });
        if (i < segments.length - 1) {
          if (entry.type !== "tree" || !entry.sha) break;
          treeSha = entry.sha;
        }
      }
    }
    return resolved;
  }

  private async getBranchRefShaOrNull(
    ctx: ConnectorExecutionContext,
    encodedOwner: string,
    encodedRepo: string,
    encodedBranchSegments: string,
  ): Promise<string | null> {
    try {
      const { data } = await this.requestJson<GitHubRefResponsePayload>(ctx, {
        pathname: `/repos/${encodedOwner}/${encodedRepo}/git/ref/heads/${encodedBranchSegments}`,
      });
      if (typeof data?.object?.sha === "string" && data.object.sha.length > 0) {
        return data.object.sha;
      }
      return null;
    } catch (error) {
      if (isConnectorError(error) && error.statusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  private async verifyExistingProposalCommit(
    ctx: ConnectorExecutionContext,
    encodedOwner: string,
    encodedRepo: string,
    commitSha: string,
    expectedBaseSha: string,
    expectedIdempotencyKey: string,
  ): Promise<boolean> {
    const { data } = await this.requestJson<GitHubCommitResponsePayload>(ctx, {
      pathname: `/repos/${encodedOwner}/${encodedRepo}/git/commits/${encodeURIComponent(commitSha)}`,
    });

    const message = typeof data?.message === "string" ? data.message : "";
    const parents = Array.isArray(data?.parents) ? data.parents : [];
    const hasMatchingParent = parents.some(
      (p) =>
        typeof p?.sha === "string" &&
        p.sha.toLowerCase() === expectedBaseSha.toLowerCase(),
    );

    return (
      hasMatchingParent &&
      commitMatchesProposalIdempotency(message, expectedIdempotencyKey)
    );
  }

  private async findExistingPullRequest(
    ctx: ConnectorExecutionContext,
    encodedOwner: string,
    encodedRepo: string,
    owner: string,
    targetBranch: string,
    baseBranch: string,
    state: "open" | "all",
  ): Promise<{ readonly prNumber: number; readonly prUrl: string | null } | null> {
    const { data } = await this.requestJson<unknown>(ctx, {
      pathname: `/repos/${encodedOwner}/${encodedRepo}/pulls`,
      query: {
        head: `${owner}:${targetBranch}`,
        base: baseBranch,
        state,
        per_page: 10,
      },
    });

    if (!Array.isArray(data) || data.length === 0) {
      return null;
    }

    for (const rawPr of data as GitHubPullRequestPayload[]) {
      if (typeof rawPr?.number !== "number") continue;
      const headRef =
        typeof rawPr.head?.ref === "string" ? rawPr.head.ref : targetBranch;
      const baseRef =
        typeof rawPr.base?.ref === "string" ? rawPr.base.ref : baseBranch;
      if (headRef === targetBranch && baseRef === baseBranch) {
        return {
          prNumber: rawPr.number,
          prUrl: typeof rawPr.html_url === "string" ? rawPr.html_url : null,
        };
      }
    }

    return null;
  }
}

function toConnectorRepository(
  item: GitHubRepoPayload | null | undefined,
): ConnectorRepository | null {
  const owner = typeof item?.owner?.login === "string" ? item.owner.login : "";
  const name = typeof item?.name === "string" ? item.name : "";
  const fullName =
    typeof item?.full_name === "string"
      ? item.full_name
      : owner && name
        ? `${owner}/${name}`
        : "";
  if (!item || !owner || !name || !fullName) return null;

  return {
    id: String(item.id ?? fullName),
    provider: "github",
    owner,
    name,
    fullName,
    defaultBranch:
      typeof item.default_branch === "string" && item.default_branch
        ? item.default_branch
        : "main",
    isPrivate: Boolean(item.private),
    description: typeof item.description === "string" ? item.description : null,
    htmlUrl:
      typeof item.html_url === "string"
        ? item.html_url
        : `https://github.com/${fullName}`,
    updatedAt:
      typeof item.updated_at === "string"
        ? item.updated_at
        : new Date(0).toISOString(),
    permissions: item.permissions
      ? {
          pull: Boolean(item.permissions.pull),
          push: Boolean(item.permissions.push),
          admin:
            typeof item.permissions.admin === "boolean"
              ? item.permissions.admin
              : undefined,
        }
      : undefined,
  };
}

function createdCommitTreeSha(sha: string): string {
  return sha;
}

export function createGitHubConnectorClient(
  options?: GitHubConnectorClientOptions,
): GitHubConnectorClient {
  return new GitHubConnectorClient(options);
}
