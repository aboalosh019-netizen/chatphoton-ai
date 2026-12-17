"use client";

import type { Dictionary } from "@/config/i18n";

/**
 * Client handling of the `?github_oauth=connected|error&reason=<code>` query
 * params set by `GET /api/connectors/github/oauth/callback`. The `reason` value
 * is never rendered: only known codes map to fixed localized strings.
 */

export const GITHUB_OAUTH_QUERY_PARAM = "github_oauth";
export const GITHUB_OAUTH_REASON_PARAM = "reason";

const KNOWN_REASONS = [
  "access_denied",
  "state_invalid",
  "state_expired",
  "missing_code",
  "exchange_failed",
  "token_invalid",
  "insufficient_scope",
  "not_configured",
  "unauthenticated",
  "storage_failed",
] as const;

export type GitHubOAuthReason = (typeof KNOWN_REASONS)[number] | "unknown";

export type GitHubOAuthCallbackOutcome =
  | { readonly status: "connected" }
  | { readonly status: "error"; readonly reason: GitHubOAuthReason };

const isKnownReason = (value: string | null): value is (typeof KNOWN_REASONS)[number] =>
  value !== null && (KNOWN_REASONS as readonly string[]).includes(value);

/** Parses the callback outcome from a query string (no side effects). */
export function parseGitHubOAuthCallback(search: string): GitHubOAuthCallbackOutcome | null {
  const params = new URLSearchParams(search);
  const status = params.get(GITHUB_OAUTH_QUERY_PARAM);
  if (status === "connected") return { status: "connected" };
  if (status === "error") {
    const reason = params.get(GITHUB_OAUTH_REASON_PARAM);
    return { status: "error", reason: isKnownReason(reason) ? reason : "unknown" };
  }
  return null;
}

/**
 * Reads the callback outcome from the current URL and strips the
 * `github_oauth` / `reason` params with `history.replaceState` (no reload,
 * no new history entry). Returns `null` when the URL carries no outcome.
 */
export function consumeGitHubOAuthCallbackParams(
  win: Pick<Window, "location" | "history"> | undefined = typeof window === "undefined"
    ? undefined
    : window,
): GitHubOAuthCallbackOutcome | null {
  if (!win) return null;
  const url = new URL(win.location.href);
  if (!url.searchParams.has(GITHUB_OAUTH_QUERY_PARAM)) return null;
  const outcome = parseGitHubOAuthCallback(url.search);
  url.searchParams.delete(GITHUB_OAUTH_QUERY_PARAM);
  url.searchParams.delete(GITHUB_OAUTH_REASON_PARAM);
  try {
    win.history.replaceState(win.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore: the banner still shows even if the URL cannot be rewritten.
  }
  return outcome;
}

export function describeGitHubOAuthReason(
  reason: GitHubOAuthReason,
  c: Dictionary["connectors"],
): string {
  switch (reason) {
    case "access_denied":
      return c.oauthErrorDenied;
    case "state_invalid":
    case "state_expired":
    case "missing_code":
      return c.oauthErrorState;
    case "insufficient_scope":
      return c.oauthErrorScope;
    case "not_configured":
      return c.oauthErrorUnavailable;
    case "unauthenticated":
      return c.errorSignIn;
    default:
      return c.oauthErrorGeneric;
  }
}

/** Current internal path (minus callback params) used as the OAuth `returnTo`. */
export function currentReturnToPath(): string {
  if (typeof window === "undefined") return "/";
  const url = new URL(window.location.href);
  url.searchParams.delete(GITHUB_OAUTH_QUERY_PARAM);
  url.searchParams.delete(GITHUB_OAUTH_REASON_PARAM);
  return `${url.pathname}${url.search}`;
}
