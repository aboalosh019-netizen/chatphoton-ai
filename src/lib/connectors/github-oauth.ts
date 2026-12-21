import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import {
  computeConnectorIntegrityMac,
  encryptConnectorToken,
  formatSafeConnectorError,
  isConnectorConfigError,
  isConnectorEncryptionConfigured,
  verifyConnectorIntegrityMac,
} from "@/lib/connectors/crypto";
import {
  createGitHubConnectorClient,
  isConnectorError,
  sanitizeConnectorMessage,
} from "@/lib/connectors/github-client";
import type { GitHubConnectorDependencies } from "@/lib/connectors/github-service";
import { checkDistributedRateLimit } from "@/lib/security/rate-limit";
import { requireApiAuth } from "@/lib/supabase/auth-guard";
import { sanitizeRedirectPath } from "@/lib/validation/auth";

/**
 * One-click GitHub OAuth App connection (authorization-code flow).
 *
 * Security invariants:
 * - Both routes require the caller's verified Supabase session; `user_id`
 *   always comes from that session, never from the request.
 * - `state` is `base64url(payload).hmacHex` where the HMAC-SHA256 key is an
 *   HKDF subkey of `CONNECTOR_ENCRYPTION_KEY` (see `crypto.ts`). It binds the
 *   user id, a 256-bit random nonce, the issue time (10-minute TTL) and a
 *   sanitized internal `returnTo` path.
 * - The nonce is also stored in a one-time `HttpOnly`, `SameSite=Lax` cookie
 *   scoped to the callback path; the callback compares it in constant time and
 *   always clears it.
 * - GitHub origins are hardcoded; `redirect_uri` comes from the canonical
 *   `NEXT_PUBLIC_APP_URL` (the request origin is used only outside production).
 * - Tokens, client secrets, codes and raw upstream errors never reach URLs,
 *   responses or logs. Failures redirect with a fixed `reason` code only.
 */

export const GITHUB_OAUTH_AUTHORIZE_URL = "https://github.com/login/oauth/authorize" as const;
export const GITHUB_OAUTH_TOKEN_URL = "https://github.com/login/oauth/access_token" as const;
export const GITHUB_OAUTH_SCOPE = "repo read:user" as const;
export const GITHUB_OAUTH_CALLBACK_PATH = "/api/connectors/github/oauth/callback" as const;
export const GITHUB_OAUTH_STATE_COOKIE = "cp_gh_oauth_state" as const;
export const GITHUB_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
export const GITHUB_OAUTH_STATE_TTL_SECONDS = GITHUB_OAUTH_STATE_TTL_MS / 1000;
export const GITHUB_OAUTH_QUERY_PARAM = "github_oauth" as const;
export const GITHUB_OAUTH_REASON_PARAM = "reason" as const;

const STATE_PURPOSE = "github-oauth-state";
const STATE_VERSION = 1;
const STATE_MAX_LENGTH = 2048;
const STATE_FUTURE_SKEW_MS = 60_000;
const RETURN_TO_MAX_LENGTH = 512;
const TOKEN_EXCHANGE_TIMEOUT_MS = 10_000;
const TOKEN_RESPONSE_MAX_BYTES = 16 * 1024;
const START_RATE_LIMIT = { limit: 10, windowMs: 60_000 } as const;

const NONCE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAC_PATTERN = /^[0-9a-f]{64}$/;
const CODE_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;
const OAUTH_TOKEN_PATTERN = /^gho_[A-Za-z0-9_]{16,251}$/;
const FORBIDDEN_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Fixed, non-sensitive failure codes carried in `?github_oauth=error&reason=`. */
export type GitHubOAuthErrorReason =
  | "access_denied"
  | "state_invalid"
  | "state_expired"
  | "missing_code"
  | "exchange_failed"
  | "token_invalid"
  | "insufficient_scope"
  | "not_configured"
  | "unauthenticated"
  | "storage_failed";

export interface GitHubOAuthDependencies extends GitHubConnectorDependencies {
  /** Test-only `fetch` for the token exchange (the URL stays hardcoded). */
  readonly fetchImpl?: typeof fetch;
}

interface OAuthStatePayload {
  readonly v: typeof STATE_VERSION;
  readonly uid: string;
  readonly n: string;
  readonly iat: number;
  readonly rt: string;
}

type StateVerification =
  | { readonly ok: true; readonly payload: OAuthStatePayload }
  | { readonly ok: false; readonly reason: "state_invalid" | "state_expired" };

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const envOf = (deps?: GitHubConnectorDependencies) => deps?.env ?? process.env;

/** `true` only when both OAuth App credentials are configured (non-empty). */
export function isGitHubOAuthAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return nonEmpty(env.GITHUB_OAUTH_CLIENT_ID) && nonEmpty(env.GITHUB_OAUTH_CLIENT_SECRET);
}

function isProduction(env: NodeJS.ProcessEnv): boolean {
  return (env.NODE_ENV ?? process.env.NODE_ENV) === "production";
}

/**
 * Canonical application origin for `redirect_uri`: `NEXT_PUBLIC_APP_URL`
 * (as in `env.ts` / auth emails). Only outside production does it fall back to
 * the parsed request origin (as `/auth/callback` does). Returns `null` (fail
 * closed) when no trustworthy origin exists.
 */
export function resolveOAuthAppOrigin(
  request: Pick<NextRequest, "nextUrl">,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const production = isProduction(env);
  const raw = env.NEXT_PUBLIC_APP_URL?.trim();
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.username || parsed.password) return null;
      if (parsed.protocol === "https:") return parsed.origin;
      if (parsed.protocol === "http:" && (!production || LOOPBACK_HOSTS.has(parsed.hostname))) {
        return parsed.origin;
      }
    } catch {
      // Malformed configuration: fail closed below.
    }
    return null;
  }
  if (production) return null;
  const origin = request.nextUrl.origin;
  return /^https?:\/\/[^/]+$/.test(origin) ? origin : null;
}

/**
 * Accepts only internal absolute paths (`/…`): never `//`, backslashes,
 * control characters, external URLs, or API routes. Falls back to `/`.
 * The fragment is dropped.
 */
export function sanitizeOAuthReturnTo(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  if (
    raw.length === 0 ||
    raw.length > RETURN_TO_MAX_LENGTH ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("\\") ||
    FORBIDDEN_CHAR_PATTERN.test(raw)
  ) {
    return "/";
  }
  const safe = sanitizeRedirectPath(raw, "/");
  let parsed: URL;
  try {
    parsed = new URL(safe, "http://return-to.invalid");
  } catch {
    return "/";
  }
  if (parsed.origin !== "http://return-to.invalid") return "/";
  const lowerPath = parsed.pathname.toLowerCase();
  if (lowerPath === "/api" || lowerPath.startsWith("/api/")) return "/";
  parsed.searchParams.delete(GITHUB_OAUTH_QUERY_PARAM);
  parsed.searchParams.delete(GITHUB_OAUTH_REASON_PARAM);
  return `${parsed.pathname}${parsed.search}`;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time string equality (length-independent via SHA-256 digests). */
export function timingSafeStringEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

export function signGitHubOAuthState(
  payload: Omit<OAuthStatePayload, "v">,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const body = Buffer.from(
    JSON.stringify({ v: STATE_VERSION, ...payload }),
    "utf8",
  ).toString("base64url");
  return `${body}.${computeConnectorIntegrityMac(STATE_PURPOSE, body, env)}`;
}

/** Verifies the `state` signature, shape and 10-minute TTL (not the user). */
export function verifyGitHubOAuthState(
  state: unknown,
  env: NodeJS.ProcessEnv,
  nowMs: number,
): StateVerification {
  const invalid = { ok: false, reason: "state_invalid" } as const;
  if (typeof state !== "string" || state.length === 0 || state.length > STATE_MAX_LENGTH) {
    return invalid;
  }
  const parts = state.split(".");
  if (parts.length !== 2) return invalid;
  const [body, mac] = parts as [string, string];
  if (!BASE64URL_PATTERN.test(body) || !MAC_PATTERN.test(mac)) return invalid;
  if (!verifyConnectorIntegrityMac(STATE_PURPOSE, body, mac, env)) return invalid;

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return invalid;
  }
  if (!decoded || typeof decoded !== "object") return invalid;
  const p = decoded as Record<string, unknown>;
  if (
    p.v !== STATE_VERSION ||
    !nonEmpty(p.uid) ||
    p.uid.length > 128 ||
    typeof p.n !== "string" ||
    !NONCE_PATTERN.test(p.n) ||
    typeof p.iat !== "number" ||
    !Number.isSafeInteger(p.iat) ||
    typeof p.rt !== "string"
  ) {
    return invalid;
  }
  if (nowMs - p.iat > GITHUB_OAUTH_STATE_TTL_MS || p.iat - nowMs > STATE_FUTURE_SKEW_MS) {
    return { ok: false, reason: "state_expired" };
  }
  return {
    ok: true,
    payload: {
      v: STATE_VERSION,
      uid: p.uid,
      n: p.n,
      iat: p.iat,
      // Defense in depth: re-sanitize even though the payload is signed.
      rt: sanitizeOAuthReturnTo(p.rt),
    },
  };
}

function stateCookieOptions(origin: string | null, env: NodeJS.ProcessEnv, maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: GITHUB_OAUTH_CALLBACK_PATH,
    maxAge,
    secure: isProduction(env) || (origin?.startsWith("https:") ?? false),
  };
}

function withNoStore<T extends NextResponse>(response: T): T {
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

const jsonError = (status: number, error: string, message: string, headers?: Record<string, string>) =>
  withNoStore(NextResponse.json({ error, message }, { status, headers }));

const oauthNotConfigured = () =>
  jsonError(503, "CONNECTOR_NOT_CONFIGURED", "GitHub quick connect is not configured on the server.");

async function authenticate(deps?: GitHubConnectorDependencies) {
  return deps?.resolveAuth ? deps.resolveAuth() : requireApiAuth();
}

// ---------------------------------------------------------------------------
// GET /api/connectors/github/oauth/start
// ---------------------------------------------------------------------------

export async function startGitHubOAuth(request: NextRequest, deps?: GitHubOAuthDependencies) {
  const auth = await authenticate(deps);
  if (!auth.ok) return withNoStore(auth.response);

  const env = envOf(deps);
  if (!isGitHubOAuthAvailable(env) || !isConnectorEncryptionConfigured(env)) {
    return oauthNotConfigured();
  }
  const origin = resolveOAuthAppOrigin(request, env);
  if (!origin) return oauthNotConfigured();

  const rate = await (deps?.checkRateLimit ?? checkDistributedRateLimit)(
    `connector:github:oauth-start:${auth.user.id}`,
    START_RATE_LIMIT,
  );
  if (!rate.allowed) {
    return jsonError(429, "RATE_LIMITED", "Too many connection attempts. Please wait a moment.", {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  const nonce = randomBytes(32).toString("base64url");
  const returnTo = sanitizeOAuthReturnTo(request.nextUrl.searchParams.get("returnTo"));
  let state: string;
  try {
    state = signGitHubOAuthState(
      { uid: auth.user.id, n: nonce, iat: deps?.now?.() ?? Date.now(), rt: returnTo },
      env,
    );
  } catch (error) {
    if (isConnectorConfigError(error)) return oauthNotConfigured();
    throw error;
  }

  const authorize = new URL(GITHUB_OAUTH_AUTHORIZE_URL);
  authorize.searchParams.set("client_id", env.GITHUB_OAUTH_CLIENT_ID!.trim());
  authorize.searchParams.set("redirect_uri", `${origin}${GITHUB_OAUTH_CALLBACK_PATH}`);
  authorize.searchParams.set("scope", GITHUB_OAUTH_SCOPE);
  authorize.searchParams.set("state", state);

  const response = withNoStore(NextResponse.redirect(authorize, 302));
  response.cookies.set(
    GITHUB_OAUTH_STATE_COOKIE,
    nonce,
    stateCookieOptions(origin, env, GITHUB_OAUTH_STATE_TTL_SECONDS),
  );
  return response;
}

// ---------------------------------------------------------------------------
// GET /api/connectors/github/oauth/callback
// ---------------------------------------------------------------------------

async function readBoundedText(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number.parseInt(response.headers.get("content-length") ?? "", 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

type TokenExchangeResult =
  | { readonly ok: true; readonly accessToken: string }
  | { readonly ok: false; readonly reason: GitHubOAuthErrorReason };

async function exchangeGitHubOAuthCode(
  code: string,
  redirectUri: string,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
): Promise<TokenExchangeResult> {
  const failed = { ok: false, reason: "exchange_failed" } as const;
  let response: Response;
  try {
    response = await fetchImpl(GITHUB_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "ChatPhoton-AI-Connector",
      },
      body: JSON.stringify({
        client_id: env.GITHUB_OAUTH_CLIENT_ID!.trim(),
        client_secret: env.GITHUB_OAUTH_CLIENT_SECRET!.trim(),
        code,
        redirect_uri: redirectUri,
      }),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TOKEN_EXCHANGE_TIMEOUT_MS),
    });
  } catch {
    return failed;
  }

  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    return failed;
  }

  let parsed: unknown;
  try {
    const text = await readBoundedText(response, TOKEN_RESPONSE_MAX_BYTES);
    if (text === null) return failed;
    parsed = JSON.parse(text);
  } catch {
    return failed;
  }
  if (!parsed || typeof parsed !== "object") return failed;
  const record = parsed as Record<string, unknown>;
  if (record.error !== undefined) return failed;
  if (record.token_type !== undefined && String(record.token_type).toLowerCase() !== "bearer") {
    return failed;
  }
  if (typeof record.access_token !== "string" || !OAUTH_TOKEN_PATTERN.test(record.access_token)) {
    return failed;
  }
  return { ok: true, accessToken: record.access_token };
}

/**
 * Builds the final same-origin redirect. `returnTo` is always a sanitized
 * internal path; only `github_oauth` and a fixed `reason` code are appended.
 */
function finishRedirect(
  origin: string,
  returnTo: string,
  env: NodeJS.ProcessEnv,
  outcome: { readonly ok: true } | { readonly ok: false; readonly reason: GitHubOAuthErrorReason },
) {
  const target = new URL(sanitizeOAuthReturnTo(returnTo), origin);
  if (target.origin !== origin) target.href = new URL("/", origin).href;
  if (outcome.ok) {
    target.searchParams.set(GITHUB_OAUTH_QUERY_PARAM, "connected");
  } else {
    target.searchParams.set(GITHUB_OAUTH_QUERY_PARAM, "error");
    target.searchParams.set(GITHUB_OAUTH_REASON_PARAM, outcome.reason);
  }
  const response = withNoStore(NextResponse.redirect(target, 302));
  // One-time use: always clear the state cookie, whatever the outcome.
  response.cookies.set(GITHUB_OAUTH_STATE_COOKIE, "", stateCookieOptions(origin, env, 0));
  return response;
}

export async function completeGitHubOAuth(request: NextRequest, deps?: GitHubOAuthDependencies) {
  const env = envOf(deps);
  const nowMs = deps?.now?.() ?? Date.now();
  const params = request.nextUrl.searchParams;
  const cookieNonce = request.cookies.get(GITHUB_OAUTH_STATE_COOKIE)?.value ?? "";
  const canonicalOrigin = resolveOAuthAppOrigin(request, env);
  const redirectOrigin = canonicalOrigin ?? request.nextUrl.origin;
  const fail = (reason: GitHubOAuthErrorReason, returnTo = "/") =>
    finishRedirect(redirectOrigin, returnTo, env, { ok: false, reason });

  const auth = await authenticate(deps);
  if (!auth.ok) return fail("unauthenticated");

  if (!canonicalOrigin || !isGitHubOAuthAvailable(env) || !isConnectorEncryptionConfigured(env)) {
    return fail("not_configured");
  }

  let verified: StateVerification;
  try {
    verified = verifyGitHubOAuthState(params.get("state"), env, nowMs);
  } catch (error) {
    if (isConnectorConfigError(error)) return fail("not_configured");
    throw error;
  }
  if (!verified.ok) return fail(verified.reason);
  // Cross-user replay: the signed state must belong to the current session.
  if (!timingSafeStringEqual(verified.payload.uid, auth.user.id)) return fail("state_invalid");
  const returnTo = verified.payload.rt;
  // Login-CSRF / injection: the browser must hold the matching one-time nonce.
  if (!NONCE_PATTERN.test(cookieNonce) || !timingSafeStringEqual(cookieNonce, verified.payload.n)) {
    return fail("state_invalid", returnTo);
  }

  const upstreamError = params.get("error");
  if (upstreamError !== null) {
    return fail(upstreamError === "access_denied" ? "access_denied" : "exchange_failed", returnTo);
  }

  const code = params.get("code") ?? "";
  if (!CODE_PATTERN.test(code)) return fail("missing_code", returnTo);

  const exchange = await exchangeGitHubOAuthCode(
    code,
    `${canonicalOrigin}${GITHUB_OAUTH_CALLBACK_PATH}`,
    env,
    deps?.fetchImpl ?? fetch,
  );
  if (!exchange.ok) return fail(exchange.reason, returnTo);
  const token = exchange.accessToken;

  let identity;
  try {
    identity = await (deps?.createClient?.() ?? createGitHubConnectorClient()).verifyAuthenticatedAccount({
      accessToken: token,
      authType: "oauth",
      signal: request.signal,
    });
  } catch (error) {
    if (isConnectorError(error) && error.code === "CONNECTOR_AUTH_INVALID") {
      return fail("token_invalid", returnTo);
    }
    console.error("[connectors/github/oauth]", sanitizeConnectorMessage(formatSafeConnectorError(error), token));
    return fail("exchange_failed", returnTo);
  }

  if (!identity.scopes.includes("repo")) return fail("insufficient_scope", returnTo);

  let secret;
  try {
    secret = encryptConnectorToken(token, { env });
  } catch (error) {
    if (isConnectorConfigError(error)) return fail("not_configured", returnTo);
    console.error("[connectors/github/oauth]", sanitizeConnectorMessage(formatSafeConnectorError(error), token));
    return fail("storage_failed", returnTo);
  }

  const { error } = await auth.supabase
    .from("user_connectors")
    .upsert(
      {
        user_id: auth.user.id,
        provider: "github",
        auth_type: "oauth",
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
    );
  if (error) return fail("storage_failed", returnTo);

  return finishRedirect(canonicalOrigin, returnTo, env, { ok: true });
}
