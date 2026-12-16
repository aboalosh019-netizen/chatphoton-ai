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
import { verifyStoredProposal } from "@/lib/connectors/proposals";
import {
  CONNECTOR_FAILURE_MESSAGES,
  CONNECTOR_PUBLIC_COLUMNS,
  isMissingConnectorSchemaError,
  loadGitHubConnectorCredential,
  type DbErrorLike,
} from "@/lib/connectors/store";
import {
  connectGitHubPatSchema,
  githubRepoIdentifierObjectSchema,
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

const PROPOSAL_COLUMNS =
  "id, user_id, provider, owner, repo, base_branch, base_sha, target_branch, title, description, files_json, status, idempotency_key, pr_number, pr_url, commit_sha, updated_at";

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
  | "updated_at"
>;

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
}

const DISCONNECTED_STATUS: GitHubConnectorStatusDto = {
  connected: false,
  accountLogin: null,
  avatarUrl: null,
  scopes: [],
  updatedAt: null,
};

export async function getGitHubConnectorStatus(deps?: GitHubConnectorDependencies) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  if (!isConnectorEncryptionConfigured(envOf(deps))) return notConfigured();

  const { data, error } = await auth.supabase
    .from("user_connectors")
    .select(CONNECTOR_PUBLIC_COLUMNS)
    .eq("user_id", auth.user.id)
    .eq("provider", "github")
    .maybeSingle();

  if (error) return dbFailure(error, "DB_READ_FAILED");
  if (!data) return json(DISCONNECTED_STATUS);

  const status: GitHubConnectorStatusDto = {
    connected: true,
    accountLogin: data.account_login,
    avatarUrl: data.account_avatar_url,
    scopes: Array.isArray(data.scopes) ? data.scopes : [],
    updatedAt: data.updated_at,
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
  return json(DISCONNECTED_STATUS);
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
    prUrl: row.pr_url,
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

async function markProposalFailed(
  auth: Extract<ApiAuthResult, { ok: true }>,
  id: string,
) {
  await auth.supabase
    .from("connector_edit_proposals")
    .update({ status: "failed" })
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .eq("status", "applying");
}

/** POST /api/connectors/github/proposals/[id]/apply */
export async function applyGitHubProposal(
  request: NextRequest,
  id: string,
  deps?: GitHubConnectorDependencies,
) {
  const auth = await authenticate(deps);
  if (!auth.ok) return auth.response;
  const originFailure = checkOrigin(request, deps);
  if (originFailure) return originFailure;
  if (!proposalIdSchema.safeParse(id).success) return proposalNotFound();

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
    await markProposalFailed(auth, row.id);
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
      await markProposalFailed(auth, row.id);
      return errorJson(409, "BASE_BRANCH_NOT_FOUND", "The base branch no longer exists.");
    }
    if (head !== claimedRow.base_sha.toLowerCase()) {
      const existingTarget = await client.getBranchHeadSha(exec, {
        owner: claimedRow.owner,
        repo: claimedRow.repo,
        branch: claimedRow.target_branch,
      });
      if (!existingTarget) {
        await markProposalFailed(auth, row.id);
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

    // 7. Only now transition to `applied`. If this write fails the row stays
    //    `applying` and a later retry reconciles the same branch/commit/PR.
    const finalized = await auth.supabase
      .from("connector_edit_proposals")
      .update({
        status: "applied",
        pr_url: result.prUrl,
        pr_number: result.prNumber,
        commit_sha: result.commitSha,
      })
      .eq("id", claimedRow.id)
      .eq("user_id", auth.user.id)
      .eq("status", "applying");
    if (finalized.error) {
      console.error("[connectors/github] apply finalize failed", finalized.error.code ?? "");
    }

    return json({
      proposalId: claimedRow.id,
      status: "applied",
      prUrl: result.prUrl,
      prNumber: result.prNumber,
      branchName: result.targetBranch,
      commitSha: result.commitSha,
      replayed: false,
    });
  } catch (error) {
    await markProposalFailed(auth, row.id);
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
