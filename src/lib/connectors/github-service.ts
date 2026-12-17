import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  ConnectorEncryptionInputError,
  encryptConnectorToken,
  formatSafeConnectorError,
  isConnectorConfigError,
  isConnectorEncryptionConfigured,
} from "@/lib/connectors/crypto";
import {
  createGitHubConnectorClient,
  isConnectorError,
  sanitizeConnectorMessage,
  type ConnectorError,
  type GitHubConnectorClient,
} from "@/lib/connectors/github-client";
import { isGitHubOAuthAvailable } from "@/lib/connectors/github-oauth";
import {
  countUnifiedDiffChanges,
  isProposalExpired,
  verifyStoredProposal,
} from "@/lib/connectors/proposals";
import {
  CONNECTOR_FAILURE_MESSAGES,
  CONNECTOR_PUBLIC_COLUMNS,
  isMissingConnectorSchemaError,
  loadGitHubConnectorCredential,
  type DbErrorLike,
} from "@/lib/connectors/store";
import type { ConnectorAuthType } from "@/lib/connectors/types";
import {
  connectGitHubPatSchema,
  githubRepoIdentifierObjectSchema,
  isSensitiveProposalPath,
  proposalFilesSchema,
} from "@/lib/connectors/validation";
import { verifySameOriginRequest } from "@/lib/security/origin-guard";
import { checkDistributedRateLimit } from "@/lib/security/rate-limit";
import { requireApiAuth, type ApiAuthResult } from "@/lib/supabase/auth-guard";
import type { ConnectorEditProposalRow } from "@/lib/supabase/database.types";

/**
 * GitHub connector REST handlers (route files stay thin; deps are injectable
 * for tests). `user_id` always comes from the verified Supabase session and
 * every query runs through the user-scoped RLS client with an explicit
 * `user_id` filter. Tokens are never logged or returned.
 */

export interface GitHubConnectorDependencies {
  readonly resolveAuth?: () => Promise<ApiAuthResult>;
  readonly createClient?: () => GitHubConnectorClient;
  readonly verifyOrigin?: typeof verifySameOriginRequest;
  readonly checkRateLimit?: typeof checkDistributedRateLimit;
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: () => number;
}

export const CONNECTOR_REPOS_LIMIT = 50;
export const CONNECTOR_BRANCHES_LIMIT = 100;
/** An `applying` claim older than this is treated as abandoned (crash / lost worker). */
export const APPLYING_STALE_AFTER_MS = 5 * 60 * 1000;
const CONNECT_RATE_LIMIT = { limit: 10, windowMs: 60_000 } as const;
export const APPLY_RATE_LIMIT = { limit: 10, windowMs: 60_000 } as const;
export const REJECT_RATE_LIMIT = { limit: 30, windowMs: 60_000 } as const;

const PROPOSAL_COLUMNS =
  "id, user_id, provider, owner, repo, base_branch, base_sha, target_branch, title, description, files_json, status, idempotency_key, pr_number, pr_url, commit_sha, created_at, updated_at";

/** Classic/OAuth tokens expose `X-OAuth-Scopes`; fine-grained & app tokens do not. */
const SCOPE_HEADER_TOKEN_PREFIXES = ["ghp_", "gho_"] as const;
const WRITE_CAPABLE_SCOPES = ["repo", "public_repo"] as const;

type ProposalRow = Pick<
  ConnectorEditProposalRow,
  | "id"
  | "user_id"
  | "provider"
  | "owner"
  | "repo"
  | "base_branch"
  | "base_sha"
  | "target_branch"
  | "title"
  | "description"
  | "files_json"
  | "status"
  | "idempotency_key"
  | "pr_number"
  | "pr_url"
  | "commit_sha"
  | "created_at"
  | "updated_at"
>;

const PR_URL_PATTERN = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/;

/**
 * Strict pull-request URL check: exactly `https://github.com/{owner}/{repo}/pull/{n}`
 * for the proposal's own repository (owner/repo compared case-insensitively,
 * as GitHub does). Anything else is never stored or returned.
 */
export function isValidProposalPrUrl(
  url: unknown,
  owner: string,
  repo: string,
): url is string {
  if (typeof url !== "string" || url.length > 2048) return false;
  const match = PR_URL_PATTERN.exec(url);
  if (!match) return false;
  return (
    match[1]!.toLowerCase() === owner.toLowerCase() &&
    match[2]!.toLowerCase() === repo.toLowerCase() &&
    Number(match[3]) > 0
  );
}

const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers });

const errorJson = (status: number, error: string, message: string, headers?: Record<string, string>) =>
  json({ error, message }, status, headers);

const unavailable = () =>
  errorJson(503, "CONNECTOR_UNAVAILABLE", CONNECTOR_FAILURE_MESSAGES.CONNECTOR_UNAVAILABLE);
const notConfigured = () =>
  errorJson(503, "CONNECTOR_NOT_CONFIGURED", CONNECTOR_FAILURE_MESSAGES.CONNECTOR_NOT_CONFIGURED);
const proposalNotFound = () => errorJson(404, "NOT_FOUND", "Proposal not found.");

function dbFailure(error: DbErrorLike, fallback: "DB_READ_FAILED" | "DB_WRITE_FAILED") {
  if (isMissingConnectorSchemaError(error)) return unavailable();
  return errorJson(500, fallback, "Connector storage request failed.");
}

const CONNECTOR_ERROR_STATUS: Record<ConnectorError["code"], number> = {
  CONNECTOR_NOT_CONFIGURED: 503,
  CONNECTOR_NOT_CONNECTED: 409,
  // Never 401: that status is reserved for the ChatPhoton session itself.
  CONNECTOR_AUTH_INVALID: 409,
  CONNECTOR_FORBIDDEN: 403,
  CONNECTOR_NOT_FOUND: 404,
  CONNECTOR_CONFLICT: 409,
  CONNECTOR_RATE_LIMITED: 429,
  CONNECTOR_PAYLOAD_TOO_LARGE: 413,
  CONNECTOR_VALIDATION_ERROR: 400,
  CONNECTOR_UPSTREAM_ERROR: 502,
};

/** Maps any thrown error to a sanitized JSON response (never echoes secrets). */
function connectorErrorResponse(error: unknown, secret?: string) {
  if (isConnectorConfigError(error)) return notConfigured();
  if (isConnectorError(error)) {
    const status =
      error.code === "CONNECTOR_VALIDATION_ERROR" && error.statusCode === 422
        ? 422
        : CONNECTOR_ERROR_STATUS[error.code];
    const headers =
      error.code === "CONNECTOR_RATE_LIMITED" && error.retryAfterSeconds !== null
        ? { "Retry-After": String(error.retryAfterSeconds) }
        : undefined;
    return errorJson(status, error.code, sanitizeConnectorMessage(error.message, secret), headers);
  }
  console.error("[connectors/github]", formatSafeConnectorError(error));
  return errorJson(500, "CONNECTOR_INTERNAL_ERROR", "GitHub connector request failed.");
}

async function authenticate(deps?: GitHubConnectorDependencies) {
  return deps?.resolveAuth ? deps.resolveAuth() : requireApiAuth();
}

function checkOrigin(request: NextRequest, deps?: GitHubConnectorDependencies) {
  const result = (deps?.verifyOrigin ?? verifySameOriginRequest)(request);
  return result.ok ? null : result.response;
}

const envOf = (deps?: GitHubConnectorDependencies) => deps?.env ?? process.env;
const clientOf = (deps?: GitHubConnectorDependencies) =>
  deps?.createClient?.() ?? createGitHubConnectorClient();

// ---------------------------------------------------------------------------
// GET /api/connectors/github/status
// ---------------------------------------------------------------------------

export interface GitHubConnectorStatusDto {
  readonly connected: boolean;
  readonly accountLogin: string | null;
  readonly avatarUrl: string | null;
  readonly scopes: readonly string[];
  readonly updatedAt: string | null;
  /** How the stored credential was obtained; `null` when disconnected. */
  readonly authType: ConnectorAuthType | null;
  /** `true` only when both GitHub OAuth App credentials are configured. */
  readonly oauthAvailable: boolean;
}

const disconnectedStatus = (env: NodeJS.ProcessEnv): GitHubConnectorStatusDto => ({
  connected: false,
  accountLogin: null,
  avatarUrl: null,
  scopes: [],
  updatedAt: null,
  authType: null,
  oauthAvailable: isGitHubOAuthAvailable(env),
});

const toAuthType = (value: unknown): ConnectorAuthType =>
  value === "oauth" ? "oauth" : "pat";

export async function getGitHubConnectorStatus(deps?: GitHubConnectorDependencies) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  const env = envOf(deps);
  if (!isConnectorEncryptionConfigured(env)) return notConfigured();

  const { data, error } = await auth.supabase
    .from("user_connectors")
    .select(CONNECTOR_PUBLIC_COLUMNS)
    .eq("user_id", auth.user.id)
    .eq("provider", "github")
    .maybeSingle();

  if (error) return dbFailure(error, "DB_READ_FAILED");
  if (!data) return json(disconnectedStatus(env));

  const status: GitHubConnectorStatusDto = {
    connected: true,
    accountLogin: data.account_login,
    avatarUrl: data.account_avatar_url,
    scopes: Array.isArray(data.scopes) ? data.scopes : [],
    updatedAt: data.updated_at,
    authType: toAuthType(data.auth_type),
    oauthAvailable: isGitHubOAuthAvailable(env),
  };
  return json(status);
}

// ---------------------------------------------------------------------------
// POST /api/connectors/github/connect
// ---------------------------------------------------------------------------

export async function connectGitHubConnector(
  request: NextRequest,
  deps?: GitHubConnectorDependencies,
) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  const originFailure = checkOrigin(request, deps);
  if (originFailure) return originFailure;

  const env = envOf(deps);
  if (!isConnectorEncryptionConfigured(env)) return notConfigured();

  const rate = await (deps?.checkRateLimit ?? checkDistributedRateLimit)(
    `connector:github:connect:${auth.user.id}`,
    CONNECT_RATE_LIMIT,
  );
  if (!rate.allowed) {
    return errorJson(429, "RATE_LIMITED", "Too many connection attempts. Please wait a moment.", {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorJson(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = connectGitHubPatSchema.safeParse(body);
  if (!parsed.success) {
    // Zod messages for this schema never echo the token value.
    return errorJson(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid token.");
  }
  const token = parsed.data.token;

  // Fail fast (before any GitHub call) when Migration 009 is missing.
  const probe = await auth.supabase
    .from("user_connectors")
    .select("id")
    .eq("user_id", auth.user.id)
    .eq("provider", "github")
    .maybeSingle();
  if (probe.error) return dbFailure(probe.error, "DB_READ_FAILED");

  let identity;
  try {
    identity = await clientOf(deps).verifyAuthenticatedAccount({ accessToken: token });
  } catch (error) {
    if (isConnectorError(error) && error.code === "CONNECTOR_AUTH_INVALID") {
      return errorJson(400, "CONNECTOR_AUTH_INVALID", "GitHub rejected this token. Check it and try again.");
    }
    return connectorErrorResponse(error, token);
  }

  // Scope headers only describe classic/OAuth tokens. Fine-grained PAT
  // permissions are NOT reported by /user; they are verified per repository
  // when branches are listed and when a proposal is applied.
  const usesScopeHeader = SCOPE_HEADER_TOKEN_PREFIXES.some((p) => token.startsWith(p));
  if (
    usesScopeHeader &&
    !identity.scopes.some((s) => (WRITE_CAPABLE_SCOPES as readonly string[]).includes(s))
  ) {
    return errorJson(
      403,
      "CONNECTOR_INSUFFICIENT_SCOPE",
      "This classic token needs the 'repo' (or 'public_repo') scope to open pull requests.",
    );
  }

  let secret;
  try {
    secret = encryptConnectorToken(token, { env });
  } catch (error) {
    if (error instanceof ConnectorEncryptionInputError) {
      return errorJson(400, "VALIDATION_ERROR", "Invalid token.");
    }
    return connectorErrorResponse(error, token);
  }

  const { data, error } = await auth.supabase
    .from("user_connectors")
    .upsert(
      {
        user_id: auth.user.id,
        provider: "github",
        auth_type: "pat",
        account_login: identity.accountLogin.slice(0, 255),
        account_avatar_url:
          identity.accountAvatarUrl && identity.accountAvatarUrl.length <= 2048
            ? identity.accountAvatarUrl
            : null,
        encrypted_token: secret.encryptedToken,
        token_iv: secret.iv,
        token_auth_tag: secret.authTag,
        key_version: secret.keyVersion,
        scopes: [...identity.scopes],
      },
      { onConflict: "user_id,provider" },
    )
    .select(CONNECTOR_PUBLIC_COLUMNS)
    .single();

  if (error || !data) return dbFailure(error ?? {}, "DB_WRITE_FAILED");

  return json({
    connected: true,
    accountLogin: data.account_login,
    avatarUrl: data.account_avatar_url,
    scopes: Array.isArray(data.scopes) ? data.scopes : [],
    updatedAt: data.updated_at,
    authType: toAuthType(data.auth_type),
    oauthAvailable: isGitHubOAuthAvailable(env),
    permissionCheck: usesScopeHeader ? "oauth_scopes" : "per_repository",
  });
}

// ---------------------------------------------------------------------------
// DELETE /api/connectors/github/disconnect
// ---------------------------------------------------------------------------

export async function disconnectGitHubConnector(
  request: NextRequest,
  deps?: GitHubConnectorDependencies,
) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  const originFailure = checkOrigin(request, deps);
  if (originFailure) return originFailure;

  const { error } = await auth.supabase
    .from("user_connectors")
    .delete()
    .eq("user_id", auth.user.id)
    .eq("provider", "github");

  if (error) return dbFailure(error, "DB_WRITE_FAILED");
  return json(disconnectedStatus(envOf(deps)));
}

// ---------------------------------------------------------------------------
// Shared: authenticated + configured + decrypted credential
// ---------------------------------------------------------------------------

async function withCredential(deps: GitHubConnectorDependencies | undefined) {
  const auth = await authenticate(deps);
  if (!auth.ok) return { ok: false as const, response: auth.response };
  const env = envOf(deps);
  if (!isConnectorEncryptionConfigured(env)) {
    return { ok: false as const, response: notConfigured() };
  }
  const credential = await loadGitHubConnectorCredential(auth.supabase, auth.user.id, env);
  if (!credential.ok) {
    return {
      ok: false as const,
      response: errorJson(credential.status, credential.code, credential.message),
    };
  }
  return { ok: true as const, auth, accessToken: credential.accessToken, env };
}

// ---------------------------------------------------------------------------
// GET /api/connectors/github/repos?q=
// ---------------------------------------------------------------------------

const repoQuerySchema = z
  .string()
  .trim()
  .max(120, { message: "Search query is too long." })
  .refine((v) => !/[\x00-\x1f\x7f]/.test(v), { message: "Invalid search query." });

export async function listGitHubConnectorRepos(
  request: NextRequest,
  deps?: GitHubConnectorDependencies,
) {
  const rawQuery = request.nextUrl.searchParams.get("q") ?? "";
  const ctx = await withCredential(deps);
  if (!ctx.ok) return ctx.response;

  const query = repoQuerySchema.safeParse(rawQuery);
  if (!query.success) {
    return errorJson(400, "VALIDATION_ERROR", query.error.issues[0]?.message ?? "Invalid query.");
  }

  try {
    const result = await clientOf(deps).listRepositories(
      { accessToken: ctx.accessToken, signal: request.signal },
      {
        perPage: query.data ? 100 : CONNECTOR_REPOS_LIMIT,
        query: query.data || undefined,
        sort: "updated",
      },
    );
    const repositories = result.repositories.slice(0, CONNECTOR_REPOS_LIMIT).map((r) => ({
      owner: r.owner,
      name: r.name,
      fullName: r.fullName,
      defaultBranch: r.defaultBranch,
      isPrivate: r.isPrivate,
      description: r.description,
      updatedAt: r.updatedAt,
      canPush: r.permissions?.push ?? null,
    }));
    return json({ repositories });
  } catch (error) {
    return connectorErrorResponse(error, ctx.accessToken);
  }
}

// ---------------------------------------------------------------------------
// GET /api/connectors/github/branches?owner=&repo=
// ---------------------------------------------------------------------------

export async function listGitHubConnectorBranches(
  request: NextRequest,
  deps?: GitHubConnectorDependencies,
) {
  const params = request.nextUrl.searchParams;
  const ctx = await withCredential(deps);
  if (!ctx.ok) return ctx.response;

  const target = githubRepoIdentifierObjectSchema.safeParse({
    owner: params.get("owner") ?? "",
    repo: params.get("repo") ?? "",
  });
  if (!target.success) {
    return errorJson(400, "VALIDATION_ERROR", target.error.issues[0]?.message ?? "Invalid repository.");
  }

  const client = clientOf(deps);
  const exec = { accessToken: ctx.accessToken, signal: request.signal };
  try {
    // Verifies the connected credential can access this repository.
    const repository = await client.getRepository(exec, target.data);
    const result = await client.listBranches(exec, {
      ...target.data,
      limit: CONNECTOR_BRANCHES_LIMIT,
    });
    return json({
      owner: repository.owner,
      repo: repository.name,
      defaultBranch: repository.defaultBranch,
      canPush: repository.permissions?.push ?? null,
      branches: result.branches.map((b) => ({ name: b.name, isProtected: b.isProtected })),
      hasMore: result.hasMore,
    });
  } catch (error) {
    return connectorErrorResponse(error, ctx.accessToken);
  }
}

// ---------------------------------------------------------------------------
// Proposals: apply / reject
// ---------------------------------------------------------------------------

const proposalIdSchema = z.uuid();

function appliedResponse(row: ProposalRow, replayed: boolean) {
  return json({
    proposalId: row.id,
    status: "applied",
    prUrl: isValidProposalPrUrl(row.pr_url, row.owner, row.repo) ? row.pr_url : null,
    prNumber: row.pr_number,
    branchName: row.target_branch,
    commitSha: row.commit_sha,
    replayed,
  });
}

const inProgress = () =>
  errorJson(409, "PROPOSAL_IN_PROGRESS", "This proposal is already being applied.", {
    "Retry-After": "5",
  });

async function loadOwnedProposal(
  auth: Extract<ApiAuthResult, { ok: true }>,
  id: string,
) {
  const { data, error } = await auth.supabase
    .from("connector_edit_proposals")
    .select(PROPOSAL_COLUMNS)
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  return { row: (data ?? null) as ProposalRow | null, error };
}

/**
 * Optimistically-locked `applying -> failed` transition: only the worker that
 * still owns the claim (same `updated_at`) may fail it, so a late worker can
 * never overwrite a row that was stale-recovered (or finalized) by another.
 */
async function markProposalFailed(
  auth: Extract<ApiAuthResult, { ok: true }>,
  claimedRow: Pick<ProposalRow, "id" | "updated_at">,
) {
  await auth.supabase
    .from("connector_edit_proposals")
    .update({ status: "failed" })
    .eq("id", claimedRow.id)
    .eq("user_id", auth.user.id)
    .eq("status", "applying")
    .eq("updated_at", claimedRow.updated_at);
}

/** Apply failure codes that will fail again unless the user drafts a new proposal. */
const NON_RETRYABLE_APPLY_ERRORS: ReadonlySet<string> = new Set([
  "BASE_SHA_DRIFT",
  "BASE_BRANCH_NOT_FOUND",
  "PROPOSAL_INTEGRITY_FAILED",
  "PROPOSAL_EXPIRED",
  "PROPOSAL_REJECTED",
  "PROPOSAL_NOT_ELIGIBLE",
  "NOT_FOUND",
  "VALIDATION_ERROR",
  "CONNECTOR_VALIDATION_ERROR",
  "CONNECTOR_NOT_FOUND",
  "CONNECTOR_CONFLICT",
  "CONNECTOR_PAYLOAD_TOO_LARGE",
  "CONNECTOR_NOT_CONFIGURED",
  "FORBIDDEN_ORIGIN",
]);

/** Adds `retryable: boolean` to every JSON error body of the apply route. */
async function withRetryableFlag(response: Response): Promise<Response> {
  if (response.status < 400) return response;
  let body: unknown;
  try {
    body = await response.clone().json();
  } catch {
    return response;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return response;
  const record = body as Record<string, unknown>;
  const code = typeof record.error === "string" ? record.error : "";
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "content-length") headers[key] = value;
  });
  return json({ ...record, retryable: !NON_RETRYABLE_APPLY_ERRORS.has(code) }, response.status, headers);
}

const proposalExpired = () =>
  errorJson(410, "PROPOSAL_EXPIRED", "This proposal is older than 7 days. Ask for a fresh proposal.");

async function enforceProposalRateLimit(
  deps: GitHubConnectorDependencies | undefined,
  key: string,
  options: { readonly limit: number; readonly windowMs: number },
) {
  const rate = await (deps?.checkRateLimit ?? checkDistributedRateLimit)(key, options);
  if (rate.allowed) return null;
  return errorJson(429, "RATE_LIMITED", "Too many proposal actions. Please wait a moment.", {
    "Retry-After": String(rate.retryAfterSeconds),
  });
}

/**
 * POST /api/connectors/github/proposals/[id]/apply
 * Every error body carries `retryable: boolean`.
 */
export async function applyGitHubProposal(
  request: NextRequest,
  id: string,
  deps?: GitHubConnectorDependencies,
) {
  return withRetryableFlag(await applyGitHubProposalInner(request, id, deps));
}

async function applyGitHubProposalInner(
  request: NextRequest,
  id: string,
  deps?: GitHubConnectorDependencies,
): Promise<Response> {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  const originFailure = checkOrigin(request, deps);
  if (originFailure) return originFailure;
  if (!proposalIdSchema.safeParse(id).success) return proposalNotFound();
  const limited = await enforceProposalRateLimit(
    deps,
    `connector:github:apply:${auth.user.id}`,
    APPLY_RATE_LIMIT,
  );
  if (limited) return limited;

  const env = envOf(deps);
  if (!isConnectorEncryptionConfigured(env)) return notConfigured();

  // 1. Ownership (RLS + explicit user filter): other users' proposals are 404.
  const loaded = await loadOwnedProposal(auth, id);
  if (loaded.error) return dbFailure(loaded.error, "DB_READ_FAILED");
  const row = loaded.row;
  if (!row) return proposalNotFound();

  // 2. Eligibility. Applied proposals replay their result; rejected never reopen.
  if (row.status === "applied") return appliedResponse(row, true);
  if (row.status === "rejected") {
    return errorJson(409, "PROPOSAL_REJECTED", "This proposal was rejected and cannot be applied.");
  }
  const nowMs = (deps?.now ?? Date.now)();
  if (isProposalExpired(row.created_at, nowMs)) return proposalExpired();
  const staleBefore = new Date(nowMs - APPLYING_STALE_AFTER_MS).toISOString();
  const claimIsStale = Date.parse(row.updated_at) < nowMs - APPLYING_STALE_AFTER_MS;
  if (row.status === "applying" && !claimIsStale) return inProgress();

  // 3. Integrity (owner-writable RLS rows are sealed by a server MAC).
  let verified;
  try {
    verified = verifyStoredProposal(row, auth.user.id, env);
  } catch (error) {
    return connectorErrorResponse(error);
  }
  if (!verified.ok) {
    return errorJson(409, "PROPOSAL_INTEGRITY_FAILED", "This proposal failed integrity checks and cannot be applied.");
  }

  const credential = await loadGitHubConnectorCredential(auth.supabase, auth.user.id, env);
  if (!credential.ok) return errorJson(credential.status, credential.code, credential.message);

  // 4. Atomic claim: exactly one request transitions the row into `applying`.
  let claim = auth.supabase
    .from("connector_edit_proposals")
    .update({ status: "applying" })
    .eq("id", row.id)
    .eq("user_id", auth.user.id)
    .eq("status", row.status);
  if (row.status === "applying") claim = claim.lt("updated_at", staleBefore);
  const claimed = await claim.select(PROPOSAL_COLUMNS).maybeSingle();
  if (claimed.error) return dbFailure(claimed.error, "DB_WRITE_FAILED");
  if (!claimed.data) {
    const current = await loadOwnedProposal(auth, id);
    if (current.error) return dbFailure(current.error, "DB_READ_FAILED");
    if (!current.row) return proposalNotFound();
    if (current.row.status === "applied") return appliedResponse(current.row, true);
    if (current.row.status === "applying") return inProgress();
    return errorJson(409, "PROPOSAL_NOT_ELIGIBLE", "This proposal can no longer be applied.");
  }
  const claimedRow = claimed.data as ProposalRow;

  // 5. Revalidate immediately before GitHub writes: session user, ownership,
  //    status, provider, repository, base branch/SHA, target branch, files.
  const reauth = await authenticate(deps);
  let sealedAgain: ReturnType<typeof verifyStoredProposal>;
  try {
    sealedAgain = verifyStoredProposal(claimedRow, auth.user.id, env);
  } catch {
    sealedAgain = { ok: false, reason: "Integrity verification unavailable." };
  }
  if (
    !reauth.ok ||
    reauth.user.id !== auth.user.id ||
    claimedRow.status !== "applying" ||
    !sealedAgain.ok ||
    claimedRow.owner !== row.owner ||
    claimedRow.repo !== row.repo ||
    claimedRow.base_branch !== row.base_branch ||
    claimedRow.base_sha !== row.base_sha ||
    claimedRow.target_branch !== row.target_branch ||
    claimedRow.idempotency_key !== row.idempotency_key
  ) {
    await markProposalFailed(auth, claimedRow);
    return errorJson(409, "PROPOSAL_INTEGRITY_FAILED", "This proposal changed during approval and was not applied.");
  }

  const client = clientOf(deps);
  const exec = { accessToken: credential.accessToken };
  try {
    // 6. Reject base drift (never silently rebase). A target branch that already
    //    exists can only be reconciled (applyEditProposal verifies its commit
    //    parent is base_sha and carries this proposal's idempotency trailer).
    const head = await client.getBranchHeadSha(exec, {
      owner: claimedRow.owner,
      repo: claimedRow.repo,
      branch: claimedRow.base_branch,
    });
    if (!head) {
      await markProposalFailed(auth, claimedRow);
      return errorJson(409, "BASE_BRANCH_NOT_FOUND", "The base branch no longer exists.");
    }
    if (head !== claimedRow.base_sha.toLowerCase()) {
      const existingTarget = await client.getBranchHeadSha(exec, {
        owner: claimedRow.owner,
        repo: claimedRow.repo,
        branch: claimedRow.target_branch,
      });
      if (!existingTarget) {
        await markProposalFailed(auth, claimedRow);
        return errorJson(
          409,
          "BASE_SHA_DRIFT",
          "The base branch changed since this proposal was created. Ask for a fresh proposal.",
        );
      }
    }

    const result = await client.applyEditProposal(exec, {
      proposalId: claimedRow.id,
      owner: claimedRow.owner,
      repo: claimedRow.repo,
      baseBranch: claimedRow.base_branch,
      baseSha: claimedRow.base_sha,
      targetBranch: claimedRow.target_branch,
      title: claimedRow.title,
      description: claimedRow.description,
      files: sealedAgain.files,
      idempotencyKey: claimedRow.idempotency_key,
      approval: {
        approvedByUserId: auth.user.id,
        proposalStatus: "applying",
        approvedAt: new Date(nowMs).toISOString(),
      },
    });

    // 7. Only now transition to `applied`, verifying the row was actually
    //    updated (retry once). If it still is not persisted the row stays
    //    `applying` and a later retry reconciles the same branch/commit/PR.
    const prUrl = isValidProposalPrUrl(result.prUrl, claimedRow.owner, claimedRow.repo)
      ? result.prUrl
      : null;
    if (result.prUrl && !prUrl) {
      console.error("[connectors/github] apply returned an unexpected pull request URL");
    }
    const finalize = () =>
      auth.supabase
        .from("connector_edit_proposals")
        .update({
          status: "applied",
          pr_url: prUrl,
          pr_number: result.prNumber,
          commit_sha: result.commitSha,
        })
        .eq("id", claimedRow.id)
        .eq("user_id", auth.user.id)
        .eq("status", "applying")
        .select("id")
        .maybeSingle();
    let finalized = await finalize();
    if (finalized.error || !finalized.data) {
      finalized = await finalize();
    }
    if (finalized.error || !finalized.data) {
      console.error(
        "[connectors/github] apply finalize not persisted",
        finalized.error?.code ?? "NO_ROW",
      );
      return json(
        {
          proposalId: claimedRow.id,
          status: "applied_unpersisted",
          prUrl,
          prNumber: result.prNumber,
          branchName: result.targetBranch,
          commitSha: result.commitSha,
        },
        202,
      );
    }

    return json({
      proposalId: claimedRow.id,
      status: "applied",
      prUrl,
      prNumber: result.prNumber,
      branchName: result.targetBranch,
      commitSha: result.commitSha,
      replayed: false,
    });
  } catch (error) {
    await markProposalFailed(auth, claimedRow);
    return connectorErrorResponse(error, credential.accessToken);
  }
}

/** POST /api/connectors/github/proposals/[id]/reject */
export async function rejectGitHubProposal(
  request: NextRequest,
  id: string,
  deps?: GitHubConnectorDependencies,
) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  const originFailure = checkOrigin(request, deps);
  if (originFailure) return originFailure;
  if (!proposalIdSchema.safeParse(id).success) return proposalNotFound();
  const limited = await enforceProposalRateLimit(
    deps,
    `connector:github:reject:${auth.user.id}`,
    REJECT_RATE_LIMIT,
  );
  if (limited) return limited;

  const loaded = await loadOwnedProposal(auth, id);
  if (loaded.error) return dbFailure(loaded.error, "DB_READ_FAILED");
  if (!loaded.row) return proposalNotFound();

  const describeIneligible = (status: ProposalRow["status"]) => {
    if (status === "rejected") {
      return json({ proposalId: id, status: "rejected", replayed: true });
    }
    if (status === "applied") {
      return errorJson(409, "PROPOSAL_ALREADY_APPLIED", "This proposal was already applied.");
    }
    if (status === "applying") return inProgress();
    return null;
  };

  const early = describeIneligible(loaded.row.status);
  if (early) return early;
  if (isProposalExpired(loaded.row.created_at, (deps?.now ?? Date.now)())) {
    return json(
      {
        error: "PROPOSAL_EXPIRED",
        message: "This proposal is older than 7 days and can no longer be changed.",
        retryable: false,
      },
      410,
    );
  }

  const { data, error } = await auth.supabase
    .from("connector_edit_proposals")
    .update({ status: "rejected" })
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .in("status", ["pending", "failed"])
    .select("id, status")
    .maybeSingle();
  if (error) return dbFailure(error, "DB_WRITE_FAILED");
  if (!data) {
    const current = await loadOwnedProposal(auth, id);
    if (current.error) return dbFailure(current.error, "DB_READ_FAILED");
    if (!current.row) return proposalNotFound();
    return (
      describeIneligible(current.row.status) ??
      errorJson(409, "PROPOSAL_NOT_ELIGIBLE", "This proposal can no longer be rejected.")
    );
  }
  return json({ proposalId: id, status: "rejected", replayed: false });
}

// ---------------------------------------------------------------------------
// GET /api/connectors/github/proposals/[id]
// ---------------------------------------------------------------------------

export interface GitHubProposalFileDto {
  readonly path: string;
  readonly action: "create" | "update" | "delete";
  readonly diffPreview: string;
  readonly additions: number;
  readonly deletions: number;
  readonly sensitive: boolean;
}

export interface GitHubProposalDto {
  readonly id: string;
  readonly status: ProposalRow["status"];
  readonly title: string;
  readonly description: string;
  readonly baseBranch: string;
  readonly baseSha: string;
  readonly targetBranch: string;
  readonly files: readonly GitHubProposalFileDto[];
  readonly prUrl?: string;
  readonly prNumber?: number;
  readonly commitSha?: string;
  readonly integrity: "valid" | "failed";
}

/**
 * Read contract for the Stage 3 proposal card. Owner-only (other users get
 * 404), never returns file contents, and reports whether the stored row still
 * passes server-side integrity verification.
 */
export async function getGitHubProposal(id: string, deps?: GitHubConnectorDependencies) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  if (!proposalIdSchema.safeParse(id).success) return proposalNotFound();
  const env = envOf(deps);
  if (!isConnectorEncryptionConfigured(env)) return notConfigured();

  const loaded = await loadOwnedProposal(auth, id);
  if (loaded.error) return dbFailure(loaded.error, "DB_READ_FAILED");
  const row = loaded.row;
  if (!row) return proposalNotFound();

  let integrity: GitHubProposalDto["integrity"];
  try {
    integrity = verifyStoredProposal(row, auth.user.id, env).ok ? "valid" : "failed";
  } catch (error) {
    return connectorErrorResponse(error);
  }

  const parsedFiles = proposalFilesSchema.safeParse(row.files_json);
  const files: GitHubProposalFileDto[] = parsedFiles.success
    ? parsedFiles.data.map((file) => {
        const counts = countUnifiedDiffChanges(file.diffPreview);
        return {
          path: file.path,
          action: file.action,
          diffPreview: file.diffPreview,
          additions: counts.additions,
          deletions: counts.deletions,
          sensitive: isSensitiveProposalPath(file.path),
        };
      })
    : [];
  if (!parsedFiles.success) integrity = "failed";

  const dto: GitHubProposalDto = {
    id: row.id,
    status: row.status,
    title: row.title,
    description: row.description,
    baseBranch: row.base_branch,
    baseSha: row.base_sha,
    targetBranch: row.target_branch,
    files,
    ...(isValidProposalPrUrl(row.pr_url, row.owner, row.repo) ? { prUrl: row.pr_url } : {}),
    ...(typeof row.pr_number === "number" && row.pr_number > 0 ? { prNumber: row.pr_number } : {}),
    ...(typeof row.commit_sha === "string" && /^[0-9a-f]{7,64}$/i.test(row.commit_sha)
      ? { commitSha: row.commit_sha }
      : {}),
    integrity,
  };
  return json(dto, 200, { "Cache-Control": "no-store" });
}
