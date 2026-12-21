/**
 * Browser-side client for the GitHub connector API routes.
 *
 * Security: the Fine-grained PAT only ever travels in the body of
 * `POST /api/connectors/github/connect`; it is never logged, cached, stored,
 * or returned by any function here. Error messages come from the server's
 * sanitized `message` field.
 */

const BASE = "/api/connectors/github";

export interface ApiFailure {
  readonly ok: false;
  readonly status: number;
  /** Stable machine-readable code (e.g. `CONNECTOR_AUTH_INVALID`), or `NETWORK_ERROR`. */
  readonly code: string;
  readonly message: string;
  /** Only present on apply failures; `false` means retrying cannot succeed. */
  readonly retryable?: boolean;
}

export type ApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | ApiFailure;

export interface GitHubStatus {
  readonly connected: boolean;
  readonly accountLogin: string | null;
  readonly avatarUrl: string | null;
  readonly scopes: readonly string[];
  readonly updatedAt: string | null;
  readonly permissionCheck?: "oauth_scopes" | "per_repository";
  /** How the stored credential was obtained (`null` when disconnected). */
  readonly authType?: "pat" | "oauth" | null;
  /** `true` when the server can run the one-click GitHub OAuth flow. */
  readonly oauthAvailable?: boolean;
}

export const GITHUB_OAUTH_START_PATH = `${BASE}/oauth/start` as const;

/**
 * Same-origin navigation target that starts the one-click OAuth flow. Only the
 * current internal path is sent as `returnTo`; the server re-sanitizes it.
 */
export function buildGitHubOAuthStartHref(returnTo: string): string {
  const safe =
    returnTo.startsWith("/") && !returnTo.startsWith("//") && !returnTo.includes("\\")
      ? returnTo
      : "/";
  return `${GITHUB_OAUTH_START_PATH}?returnTo=${encodeURIComponent(safe)}`;
}

export interface GitHubRepoSummary {
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly isPrivate: boolean;
  readonly description: string | null;
  readonly canPush: boolean | null;
}

export interface GitHubBranchList {
  readonly owner: string;
  readonly repo: string;
  readonly defaultBranch: string;
  readonly canPush: boolean | null;
  readonly branches: readonly { readonly name: string; readonly isProtected: boolean }[];
  readonly hasMore: boolean;
}

export type ProposalStatus =
  | "pending"
  | "applying"
  | "applied"
  | "rejected"
  | "failed";

export interface ProposalFile {
  readonly path: string;
  readonly action: "create" | "update" | "delete";
  readonly diffPreview: string;
  readonly additions: number;
  readonly deletions: number;
  readonly sensitive: boolean;
}

export interface ProposalDetails {
  readonly id: string;
  readonly status: ProposalStatus;
  readonly title: string;
  readonly description: string;
  readonly baseBranch: string;
  readonly targetBranch: string;
  readonly files: readonly ProposalFile[];
  readonly prUrl?: string;
  readonly prNumber?: number;
  readonly integrity: "valid" | "failed";
}

export interface ApplyOutcome {
  readonly proposalId: string;
  readonly status: "applied" | "applied_unpersisted";
  readonly prUrl: string | null;
  readonly prNumber: number | null;
}

export interface RejectOutcome {
  readonly proposalId: string;
  readonly status: "rejected";
}

const PR_URL_PATTERN = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/;

/** Only a canonical GitHub pull-request URL may ever become an `href`. */
export function safePullRequestUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return null;
  return PR_URL_PATTERN.test(value) ? value : null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isProposalId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

async function request<T>(
  path: string,
  init: RequestInit & { readonly jsonBody?: unknown } = {},
): Promise<ApiResult<T>> {
  const { jsonBody, ...rest } = init;
  const headers = new Headers(rest.headers);
  let body = rest.body;
  if (jsonBody !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(jsonBody);
  }
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...rest,
      headers,
      body,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    return { ok: false, status: 0, code: "NETWORK_ERROR", message: "Network error." };
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const rec =
      payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    return {
      ok: false,
      status: res.status,
      code: typeof rec.error === "string" ? rec.error : `HTTP_${res.status}`,
      message: typeof rec.message === "string" ? rec.message : "",
      ...(typeof rec.retryable === "boolean" ? { retryable: rec.retryable } : {}),
    };
  }
  return { ok: true, status: res.status, data: payload as T };
}

export const githubApi = {
  getStatus: (signal?: AbortSignal) => request<GitHubStatus>("/status", { signal }),

  /** The token is sent once and never retained by the caller or this module. */
  connect: (token: string) =>
    request<GitHubStatus>("/connect", { method: "POST", jsonBody: { token } }),

  disconnect: () => request<GitHubStatus>("/disconnect", { method: "DELETE" }),

  listRepos: (query: string, signal?: AbortSignal) =>
    request<{ repositories: readonly GitHubRepoSummary[] }>(
      `/repos${query ? `?q=${encodeURIComponent(query)}` : ""}`,
      { signal },
    ),

  listBranches: (owner: string, repo: string, signal?: AbortSignal) =>
    request<GitHubBranchList>(
      `/branches?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`,
      { signal },
    ),

  getProposal: (id: string, signal?: AbortSignal) =>
    request<ProposalDetails>(`/proposals/${encodeURIComponent(id)}`, { signal }),

  applyProposal: (id: string) =>
    request<ApplyOutcome>(`/proposals/${encodeURIComponent(id)}/apply`, { method: "POST" }),

  rejectProposal: (id: string) =>
    request<RejectOutcome>(`/proposals/${encodeURIComponent(id)}/reject`, {
      method: "POST",
    }),
} as const;
