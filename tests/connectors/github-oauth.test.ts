import type { User } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { decryptConnectorToken, scrubSensitiveTokens } from "@/lib/connectors/crypto";
import { GitHubConnectorClient, sanitizeConnectorMessage } from "@/lib/connectors/github-client";
import {
  GITHUB_OAUTH_CALLBACK_PATH,
  GITHUB_OAUTH_STATE_COOKIE,
  GITHUB_OAUTH_STATE_TTL_MS,
  GITHUB_OAUTH_TOKEN_URL,
  completeGitHubOAuth,
  sanitizeOAuthReturnTo,
  startGitHubOAuth,
  type GitHubOAuthDependencies,
} from "@/lib/connectors/github-oauth";
import { getGitHubConnectorStatus } from "@/lib/connectors/github-service";

import { FakeDb, FakeGitHub, TEST_ENV, USER_A, USER_B } from "./fakes";

const APP = "https://app.example.com";
const CLIENT_ID = "Iv1.testclientid0001";
const CLIENT_SECRET = "test-oauth-client-secret-value-0123456789";
const OAUTH_TOKEN = `gho_${"Q1w2E3r4T5".repeat(4)}`;
const CODE = "abc123codeXYZ";
const OAUTH_ENV = {
  ...TEST_ENV,
  GITHUB_OAUTH_CLIENT_ID: CLIENT_ID,
  GITHUB_OAUTH_CLIENT_SECRET: CLIENT_SECRET,
  NEXT_PUBLIC_APP_URL: APP,
} as unknown as NodeJS.ProcessEnv;

interface ExchangeCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function tokenExchange(
  respond: () => Response = () =>
    new Response(JSON.stringify({ access_token: OAUTH_TOKEN, token_type: "bearer", scope: "repo,read:user" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
) {
  const calls: ExchangeCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

interface Harness {
  readonly db: FakeDb;
  readonly gh: FakeGitHub;
  readonly exchange: ReturnType<typeof tokenExchange>;
  clock: number;
}

function harness(exchange = tokenExchange()): Harness {
  return { db: new FakeDb(), gh: new FakeGitHub(), exchange, clock: Date.parse("2026-12-16T00:00:00.000Z") };
}

function deps(
  h: Harness,
  userId: string | null = USER_A,
  extra: Partial<GitHubOAuthDependencies> = {},
): GitHubOAuthDependencies {
  return {
    resolveAuth: async () =>
      userId
        ? { ok: true, user: { id: userId } as User, supabase: h.db.client() }
        : { ok: false, response: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }) },
    createClient: () => new GitHubConnectorClient({ fetchImpl: h.gh.fetchImpl }),
    checkRateLimit: async () => ({ allowed: true, limit: 10, remaining: 9, retryAfterSeconds: 0 }),
    env: OAUTH_ENV,
    now: () => h.clock,
    fetchImpl: h.exchange.fetchImpl,
    ...extra,
  };
}

const startReq = (query = "", origin = APP, headers: Record<string, string> = {}) =>
  new NextRequest(`${origin}/api/connectors/github/oauth/start${query}`, { headers });

function callbackReq(params: Record<string, string>, cookie: string | null) {
  const url = new URL(`${APP}${GITHUB_OAUTH_CALLBACK_PATH}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers: Record<string, string> = {};
  if (cookie !== null) headers.cookie = `${GITHUB_OAUTH_STATE_COOKIE}=${cookie}`;
  return new NextRequest(url, { headers });
}

function decodeState(state: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(state.split(".")[0]!, "base64url").toString("utf8")) as Record<string, unknown>;
}

async function begin(h: Harness, userId = USER_A, returnTo?: string) {
  const query = returnTo === undefined ? "" : `?returnTo=${encodeURIComponent(returnTo)}`;
  const res = await startGitHubOAuth(startReq(query), deps(h, userId));
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("location")!);
  const state = location.searchParams.get("state")!;
  const nonce = res.cookies.get(GITHUB_OAUTH_STATE_COOKIE)!.value;
  return { res, location, state, nonce };
}

function outcome(res: Response) {
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("location")!);
  return {
    location,
    status: location.searchParams.get("github_oauth"),
    reason: location.searchParams.get("reason"),
  };
}

function expectCookieCleared(res: Response) {
  const header = res.headers.get("set-cookie") ?? "";
  expect(header).toContain(`${GITHUB_OAUTH_STATE_COOKIE}=;`);
  expect(header).toMatch(/Max-Age=0/i);
  expect(header).toContain(`Path=${GITHUB_OAUTH_CALLBACK_PATH}`);
  expect(header).toMatch(/HttpOnly/i);
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// GET /api/connectors/github/oauth/start
// ---------------------------------------------------------------------------

describe("OAuth start", () => {
  it("returns 401 without a session and sets no cookie", async () => {
    const h = harness();
    const res = await startGitHubOAuth(startReq(), deps(h, null));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("location")).toBeNull();
  });

  it.each([
    ["client id", { GITHUB_OAUTH_CLIENT_ID: "" }],
    ["client secret", { GITHUB_OAUTH_CLIENT_SECRET: "   " }],
    ["encryption key", { CONNECTOR_ENCRYPTION_KEY: "" }],
    ["invalid encryption key", { CONNECTOR_ENCRYPTION_KEY: "not-a-key" }],
    ["canonical origin in production", { NEXT_PUBLIC_APP_URL: "", NODE_ENV: "production" }],
    ["https origin in production", { NEXT_PUBLIC_APP_URL: "http://app.example.com", NODE_ENV: "production" }],
  ])("fails closed with 503 when the %s is missing/invalid", async (_label, override) => {
    const h = harness();
    const env = { ...OAUTH_ENV, ...override } as unknown as NodeJS.ProcessEnv;
    const res = await startGitHubOAuth(startReq(), deps(h, USER_A, { env }));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text).error).toBe("CONNECTOR_NOT_CONFIGURED");
    expect(text).not.toContain(CLIENT_SECRET);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("returns 429 when rate limited", async () => {
    const h = harness();
    const res = await startGitHubOAuth(
      startReq(),
      deps(h, USER_A, {
        checkRateLimit: async () => ({ allowed: false, limit: 10, remaining: 0, retryAfterSeconds: 30 }),
      }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("302-redirects to the hardcoded GitHub authorize URL with a signed state and a locked-down cookie", async () => {
    const h = harness();
    const { res, location, state, nonce } = await begin(h, USER_A, "/chat");

    expect(`${location.origin}${location.pathname}`).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(location.searchParams.get("redirect_uri")).toBe(`${APP}${GITHUB_OAUTH_CALLBACK_PATH}`);
    expect(location.searchParams.get("scope")).toBe("repo read:user");
    expect(res.headers.get("location")).not.toContain(CLIENT_SECRET);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const payload = decodeState(state);
    expect(payload).toMatchObject({ v: 1, uid: USER_A, n: nonce, iat: h.clock, rt: "/chat" });
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state.split(".")[1]).toMatch(/^[0-9a-f]{64}$/);

    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toContain(`${GITHUB_OAUTH_STATE_COOKIE}=${nonce}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toContain(`Path=${GITHUB_OAUTH_CALLBACK_PATH}`);
    expect(cookie).toMatch(/Max-Age=600/);
    expect(cookie).toMatch(/Secure/i);
  });

  it("uses a fresh random nonce per request", async () => {
    const h = harness();
    const a = await begin(h);
    const b = await begin(h);
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.state).not.toBe(b.state);
  });

  it("omits Secure only for a local http origin outside production, and sets it in production", async () => {
    const h = harness();
    const devEnv = { ...OAUTH_ENV, NEXT_PUBLIC_APP_URL: "http://localhost:3000", NODE_ENV: "development" } as unknown as NodeJS.ProcessEnv;
    const dev = await startGitHubOAuth(startReq("", "http://localhost:3000"), deps(h, USER_A, { env: devEnv }));
    expect(dev.status).toBe(302);
    expect(dev.headers.get("set-cookie")).not.toMatch(/Secure/i);
    expect(new URL(dev.headers.get("location")!).searchParams.get("redirect_uri")).toBe(
      `http://localhost:3000${GITHUB_OAUTH_CALLBACK_PATH}`,
    );

    const prodEnv = { ...OAUTH_ENV, NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv;
    const prod = await startGitHubOAuth(startReq(), deps(h, USER_A, { env: prodEnv }));
    expect(prod.headers.get("set-cookie")).toMatch(/Secure/i);
  });

  it("never derives redirect_uri from an untrusted Host / forwarded header", async () => {
    const h = harness();
    const res = await startGitHubOAuth(
      startReq("", "https://evil.example", { host: "evil.example", "x-forwarded-host": "evil.example" }),
      deps(h),
    );
    const redirectUri = new URL(res.headers.get("location")!).searchParams.get("redirect_uri");
    expect(redirectUri).toBe(`${APP}${GITHUB_OAUTH_CALLBACK_PATH}`);
  });

  it.each([
    "https://evil.example/phish",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/%2F%2Fevil.example",
    "/%5Cevil.example",
    "javascript:alert(1)",
    "evil.example",
    "/\tchat",
    "/api/connectors/github/disconnect",
    `/${"a".repeat(600)}`,
  ])("blocks open redirects: returnTo %j collapses to /", async (returnTo) => {
    const h = harness();
    const { state } = await begin(h, USER_A, returnTo);
    expect(decodeState(state).rt).toBe("/");
  });

  it("keeps safe internal paths and strips stale callback params", async () => {
    expect(sanitizeOAuthReturnTo("/c/abc?x=1")).toBe("/c/abc?x=1");
    expect(sanitizeOAuthReturnTo("/?github_oauth=error&reason=state_invalid&keep=1")).toBe("/?keep=1");
    expect(sanitizeOAuthReturnTo("/chat#frag")).toBe("/chat");
    expect(sanitizeOAuthReturnTo(undefined)).toBe("/");
    expect(sanitizeOAuthReturnTo("")).toBe("/");
  });
});

// ---------------------------------------------------------------------------
// GET /api/connectors/github/oauth/callback
// ---------------------------------------------------------------------------

describe("OAuth callback", () => {
  it("happy path: verifies state + cookie, exchanges the code, checks /user, stores the token encrypted as oauth", async () => {
    const h = harness();
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")];
    const { state, nonce } = await begin(h, USER_A, "/chat?x=1");
    h.clock += 60_000;

    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h));
    const out = outcome(res);
    expect(out.location.origin).toBe(APP);
    expect(out.location.pathname).toBe("/chat");
    expect(out.location.searchParams.get("x")).toBe("1");
    expect(out.status).toBe("connected");
    expect(out.reason).toBeNull();
    expectCookieCleared(res);

    // Token exchange: hardcoded origin, JSON accept, manual redirects, timeout signal.
    expect(h.exchange.calls).toHaveLength(1);
    const call = h.exchange.calls[0]!;
    expect(call.url).toBe(GITHUB_OAUTH_TOKEN_URL);
    expect(call.init?.method).toBe("POST");
    expect(new Headers(call.init?.headers).get("accept")).toBe("application/json");
    expect(call.init?.redirect).toBe("manual");
    expect(call.init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(call.init?.body))).toEqual({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code: CODE,
      redirect_uri: `${APP}${GITHUB_OAUTH_CALLBACK_PATH}`,
    });

    // Validated against GitHub /user with the new token.
    expect(h.gh.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /user"]);
    expect(h.gh.calls[0]!.auth).toBe(`Bearer ${OAUTH_TOKEN}`);

    // AES-256-GCM encrypted upsert with auth_type 'oauth'.
    expect(h.db.tables.user_connectors).toHaveLength(1);
    const row = h.db.tables.user_connectors[0]!;
    expect(row).toMatchObject({ user_id: USER_A, provider: "github", auth_type: "oauth", account_login: "octo-user" });
    expect(row.scopes).toEqual(["repo", "read:user"]);
    expect(String(row.encrypted_token)).not.toContain(OAUTH_TOKEN);
    expect(
      decryptConnectorToken(
        {
          encryptedToken: String(row.encrypted_token),
          iv: String(row.token_iv),
          authTag: String(row.token_auth_tag),
          keyVersion: Number(row.key_version),
        },
        { env: OAUTH_ENV },
      ),
    ).toBe(OAUTH_TOKEN);

    // Nothing sensitive in the redirect or logs.
    const location = res.headers.get("location")!;
    for (const secret of [OAUTH_TOKEN, CLIENT_SECRET, CODE, nonce]) expect(location).not.toContain(secret);
    for (const spy of logs) {
      for (const args of spy.mock.calls) expect(JSON.stringify(args)).not.toContain(OAUTH_TOKEN);
    }

    // Status contract reflects the OAuth connection without exposing secrets.
    const status = await (await getGitHubConnectorStatus(deps(h))).json();
    expect(status).toMatchObject({ connected: true, authType: "oauth", oauthAvailable: true });
    const serialized = JSON.stringify(status);
    for (const secret of [OAUTH_TOKEN, row.encrypted_token, row.token_iv, row.token_auth_tag]) {
      expect(serialized).not.toContain(String(secret));
    }
  });

  it("upgrades an existing PAT connection to oauth in place (upsert)", async () => {
    const h = harness();
    h.db.tables.user_connectors.push({
      id: crypto.randomUUID(),
      user_id: USER_A,
      provider: "github",
      auth_type: "pat",
      account_login: "old",
      account_avatar_url: null,
      encrypted_token: "x",
      token_iv: "x",
      token_auth_tag: "x",
      key_version: 1,
      scopes: [],
      created_at: "2026-12-01T00:00:00.000Z",
      updated_at: "2026-12-01T00:00:00.000Z",
    });
    const { state, nonce } = await begin(h);
    expect(outcome(await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h))).status).toBe(
      "connected",
    );
    expect(h.db.tables.user_connectors).toHaveLength(1);
    expect(h.db.tables.user_connectors[0]).toMatchObject({ auth_type: "oauth", account_login: "octo-user" });
  });

  it("is one-time use: replaying the callback after the cookie is cleared fails", async () => {
    const h = harness();
    const { state, nonce } = await begin(h);
    const first = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h));
    expect(outcome(first).status).toBe("connected");
    expectCookieCleared(first);

    const replay = await completeGitHubOAuth(callbackReq({ code: CODE, state }, null), deps(h));
    expect(outcome(replay)).toMatchObject({ status: "error", reason: "state_invalid" });
    expect(h.exchange.calls).toHaveLength(1);
  });

  it("rejects a CSRF state/cookie mismatch without calling GitHub", async () => {
    const h = harness();
    const { state } = await begin(h);
    const other = await begin(h);
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, other.nonce), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "state_invalid" });
    expectCookieCleared(res);
    expect(h.exchange.calls).toHaveLength(0);
    expect(h.gh.calls).toHaveLength(0);
    expect(h.db.tables.user_connectors).toHaveLength(0);
  });

  it("rejects a missing state cookie", async () => {
    const h = harness();
    const { state } = await begin(h);
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, null), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "state_invalid" });
    expectCookieCleared(res);
    expect(h.exchange.calls).toHaveLength(0);
  });

  it.each([
    ["tampered signature", (s: string) => `${s.split(".")[0]}.${"0".repeat(64)}`],
    [
      "tampered payload",
      (s: string) => {
        const payload = { ...decodeState(s), rt: "/elsewhere" };
        return `${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${s.split(".")[1]}`;
      },
    ],
    ["missing state", () => ""],
    ["garbage state", () => "not-a-state"],
  ])("rejects a %s", async (_label, mutate) => {
    const h = harness();
    const { state, nonce } = await begin(h);
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state: mutate(state) }, nonce), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "state_invalid" });
    expect(outcome(res).location.pathname).toBe("/");
    expect(h.exchange.calls).toHaveLength(0);
  });

  it("rejects an expired state (10-minute TTL)", async () => {
    const h = harness();
    const { state, nonce } = await begin(h);
    h.clock += GITHUB_OAUTH_STATE_TTL_MS + 1_000;
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "state_expired" });
    expectCookieCleared(res);
    expect(h.exchange.calls).toHaveLength(0);
  });

  it("blocks cross-user state hijack (state + cookie minted for user A, session is user B)", async () => {
    const h = harness();
    const { state, nonce } = await begin(h, USER_A, "/chat");
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h, USER_B));
    const out = outcome(res);
    expect(out).toMatchObject({ status: "error", reason: "state_invalid" });
    expect(out.location.pathname).toBe("/");
    expect(h.exchange.calls).toHaveLength(0);
    expect(h.db.tables.user_connectors).toHaveLength(0);
  });

  it("handles ?error=access_denied cleanly", async () => {
    const h = harness();
    const { state, nonce } = await begin(h, USER_A, "/chat");
    const res = await completeGitHubOAuth(
      callbackReq({ error: "access_denied", error_description: "The user has denied your application access.", state }, nonce),
      deps(h),
    );
    const out = outcome(res);
    expect(out).toMatchObject({ status: "error", reason: "access_denied" });
    expect(out.location.pathname).toBe("/chat");
    expect(res.headers.get("location")).not.toContain("denied%20your");
    expectCookieCleared(res);
    expect(h.exchange.calls).toHaveLength(0);
  });

  it("rejects a token without the repo scope and stores nothing", async () => {
    const h = harness();
    h.gh.scopesHeader = "read:user, public_repo";
    const { state, nonce } = await begin(h);
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "insufficient_scope" });
    expect(h.db.tables.user_connectors).toHaveLength(0);
  });

  it("maps a token GitHub rejects at /user to token_invalid", async () => {
    const h = harness();
    h.gh.rejectAuth = true;
    const { state, nonce } = await begin(h);
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "token_invalid" });
    expect(h.db.tables.user_connectors).toHaveLength(0);
  });

  it.each([
    [
      "an upstream error payload",
      () =>
        new Response(
          JSON.stringify({ error: "bad_verification_code", error_description: `leak ${OAUTH_TOKEN} ${CLIENT_SECRET}` }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    ],
    ["a cross-origin redirect", () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } })],
    ["a non-200 status", () => new Response("{}", { status: 500 })],
    ["a non-gho token", () => new Response(JSON.stringify({ access_token: "ghp_notAnOAuthToken1234567890" }), { status: 200 })],
    ["an oversized body", () => new Response(JSON.stringify({ access_token: OAUTH_TOKEN, pad: "x".repeat(20_000) }), { status: 200 })],
    ["invalid JSON", () => new Response("<html>", { status: 200 })],
  ])("treats %s from the token endpoint as exchange_failed without leaking it", async (_label, respond) => {
    const h = harness(tokenExchange(respond));
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")];
    const { state, nonce } = await begin(h);
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "exchange_failed" });
    const location = res.headers.get("location")!;
    for (const secret of [OAUTH_TOKEN, CLIENT_SECRET, "bad_verification_code", "evil.example"]) {
      expect(location).not.toContain(secret);
    }
    for (const spy of logs) {
      for (const args of spy.mock.calls) {
        expect(JSON.stringify(args)).not.toContain(OAUTH_TOKEN);
        expect(JSON.stringify(args)).not.toContain(CLIENT_SECRET);
      }
    }
    expect(h.gh.calls).toHaveLength(0);
    expect(h.db.tables.user_connectors).toHaveLength(0);
  });

  it("rejects a missing or malformed code", async () => {
    const h = harness();
    const { state, nonce } = await begin(h);
    const res = await completeGitHubOAuth(callbackReq({ code: "bad code/../", state }, nonce), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "missing_code" });
    expect(h.exchange.calls).toHaveLength(0);
  });

  it("requires a session and clears the cookie", async () => {
    const h = harness();
    const { state, nonce } = await begin(h);
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h, null));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "unauthenticated" });
    expectCookieCleared(res);
    expect(h.exchange.calls).toHaveLength(0);
  });

  it("fails closed when OAuth is not configured", async () => {
    const h = harness();
    const { state, nonce } = await begin(h);
    const env = { ...OAUTH_ENV, GITHUB_OAUTH_CLIENT_SECRET: "" } as unknown as NodeJS.ProcessEnv;
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h, USER_A, { env }));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "not_configured" });
    expect(h.exchange.calls).toHaveLength(0);
  });

  it("returns storage_failed when the upsert fails", async () => {
    const h = harness();
    const { state, nonce } = await begin(h);
    h.db.beforeExec = ({ op }) => (op === "upsert" ? { data: null, error: { code: "XX000", message: "boom" } } : null);
    const res = await completeGitHubOAuth(callbackReq({ code: CODE, state }, nonce), deps(h));
    expect(outcome(res)).toMatchObject({ status: "error", reason: "storage_failed" });
  });

  it("scrubs the gho_ token from logs when GitHub /user fails unexpectedly", async () => {
    const h = harness();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const throwing = (async () => {
      throw new Error(`socket closed while sending Authorization: Bearer ${OAUTH_TOKEN} (${OAUTH_TOKEN})`);
    }) as typeof fetch;
    const { state, nonce } = await begin(h);
    const res = await completeGitHubOAuth(
      callbackReq({ code: CODE, state }, nonce),
      deps(h, USER_A, { createClient: () => new GitHubConnectorClient({ fetchImpl: throwing }) }),
    );
    expect(outcome(res)).toMatchObject({ status: "error", reason: "exchange_failed" });
    for (const args of errors.mock.calls) expect(JSON.stringify(args)).not.toContain(OAUTH_TOKEN);
    expect(res.headers.get("location")).not.toContain(OAUTH_TOKEN);
  });
});

describe("gho_ token scrubbing", () => {
  it("scrubSensitiveTokens and sanitizeConnectorMessage redact gho_ alongside ghp_ and github_pat_", () => {
    const pat = `ghp_${"A1b2C3d4E5".repeat(4)}`;
    const fine = `github_pat_${"Z9y8X7w6V5".repeat(4)}`;
    const text = `oauth=${OAUTH_TOKEN} classic ${pat} fine ${fine}`;
    for (const out of [scrubSensitiveTokens(text), sanitizeConnectorMessage(text)]) {
      expect(out).not.toContain(OAUTH_TOKEN);
      expect(out).not.toContain(pat);
      expect(out).not.toContain(fine);
      expect(out).toContain("[REDACTED_TOKEN]");
    }
    expect(scrubSensitiveTokens(`GitHub said: ${OAUTH_TOKEN}`)).toBe("GitHub said: [REDACTED_TOKEN]");
  });
});

describe("status contract", () => {
  it("reports oauthAvailable only when both client id and secret are set", async () => {
    const h = harness();
    const status = async (env: Record<string, string>) =>
      (await getGitHubConnectorStatus(deps(h, USER_A, { env: env as unknown as NodeJS.ProcessEnv }))).json();
    expect(await status({ ...(OAUTH_ENV as Record<string, string>) })).toMatchObject({
      connected: false,
      authType: null,
      oauthAvailable: true,
    });
    expect((await status({ ...(OAUTH_ENV as Record<string, string>), GITHUB_OAUTH_CLIENT_ID: "" })).oauthAvailable).toBe(
      false,
    );
    expect(
      (await status({ ...(OAUTH_ENV as Record<string, string>), GITHUB_OAUTH_CLIENT_SECRET: " " })).oauthAvailable,
    ).toBe(false);
  });
});
