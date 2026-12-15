import "server-only";

import { createHash } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface RateLimitOptions {
  readonly limit: number;
  readonly windowMs: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

const DEFAULT_CHAT_LIMIT: RateLimitOptions = {
  limit: 24,
  windowMs: 60_000,
};

const buckets = new Map<string, number[]>();
const MAX_TRACKED_KEYS = 5_000;

function pruneStaleKeys(now: number, windowMs: number): void {
  if (buckets.size <= MAX_TRACKED_KEYS) return;
  const cutoff = now - windowMs;
  for (const [key, timestamps] of buckets) {
    const fresh = timestamps.filter((ts) => ts > cutoff);
    if (fresh.length === 0) {
      buckets.delete(key);
    } else {
      buckets.set(key, fresh);
    }
  }
}

/**
 * Sliding-window server-side API rate limiter (in-memory fallback / tests).
 */
export function checkRateLimit(
  key: string,
  options: RateLimitOptions = DEFAULT_CHAT_LIMIT,
  now: number = Date.now(),
): RateLimitDecision {
  pruneStaleKeys(now, options.windowMs);

  const cutoff = now - options.windowMs;
  const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);

  if (recent.length >= options.limit) {
    const oldest = recent[0] ?? now;
    const retryAfterMs = Math.max(1_000, oldest + options.windowMs - now);
    buckets.set(key, recent);
    return {
      allowed: false,
      limit: options.limit,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
    };
  }

  recent.push(now);
  buckets.set(key, recent);

  return {
    allowed: true,
    limit: options.limit,
    remaining: Math.max(0, options.limit - recent.length),
    retryAfterSeconds: 0,
  };
}

type RateLimitRpcClient = {
  rpc: (
    fn: "check_distributed_rate_limit",
    params: {
      p_bucket_key: string;
      p_limit: number;
      p_window_seconds: number;
    },
  ) => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * Persistent Supabase-backed distributed rate limiter for serverless runtimes.
 * Falls back gracefully to in-memory `checkRateLimit` if the admin client or
 * Migration 004 RPC is unavailable.
 */
export async function checkDistributedRateLimit(
  key: string,
  options: RateLimitOptions = DEFAULT_CHAT_LIMIT,
): Promise<RateLimitDecision> {
  const adminSupabase = createSupabaseAdminClient();
  if (!adminSupabase) {
    return checkRateLimit(key, options);
  }

  try {
    const rpcClient = adminSupabase as unknown as RateLimitRpcClient;
    const windowSeconds = Math.max(1, Math.ceil(options.windowMs / 1_000));
    const { data, error } = await rpcClient.rpc(
      "check_distributed_rate_limit",
      {
        p_bucket_key: key,
        p_limit: options.limit,
        p_window_seconds: windowSeconds,
      },
    );

    if (error || !data || typeof data !== "object" || Array.isArray(data)) {
      return checkRateLimit(key, options);
    }

    const row = data as Record<string, unknown>;
    if (typeof row.allowed !== "boolean") {
      return checkRateLimit(key, options);
    }

    return {
      allowed: row.allowed,
      limit: typeof row.limit === "number" ? row.limit : options.limit,
      remaining: typeof row.remaining === "number" ? row.remaining : 0,
      retryAfterSeconds:
        typeof row.retry_after_seconds === "number"
          ? row.retry_after_seconds
          : 0,
    };
  } catch {
    return checkRateLimit(key, options);
  }
}

export function buildRateLimitHeaders(
  decision: RateLimitDecision,
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(decision.limit),
    "X-RateLimit-Remaining": String(decision.remaining),
  };
  if (!decision.allowed) {
    headers["Retry-After"] = String(decision.retryAfterSeconds);
  }
  return headers;
}

export function resetRateLimitBucketsForTests(): void {
  buckets.clear();
}

export const ROUTE_RATE_LIMITS = {
  artifactRepairUser: { limit: 12, windowMs: 60_000 },
  conversationsRead: { limit: 60, windowMs: 60_000 },
  conversationsWrite: { limit: 30, windowMs: 60_000 },
  preferencesWrite: { limit: 20, windowMs: 60_000 },
  healthIp: { limit: 60, windowMs: 60_000 },
  healthGlobal: { limit: 180, windowMs: 60_000 },
  authCallbackIp: { limit: 30, windowMs: 60_000 },
  authCallbackGlobal: { limit: 180, windowMs: 60_000 },
  authLoginAccount: { limit: 10, windowMs: 60_000 },
  authLoginIp: { limit: 25, windowMs: 60_000 },
  authLoginGlobal: { limit: 180, windowMs: 60_000 },
  authSignupAccount: { limit: 5, windowMs: 600_000 },
  authSignupIp: { limit: 10, windowMs: 600_000 },
  authSignupGlobal: { limit: 120, windowMs: 60_000 },
  authForgotAccount: { limit: 4, windowMs: 900_000 },
  authForgotIp: { limit: 10, windowMs: 900_000 },
  authForgotGlobal: { limit: 90, windowMs: 60_000 },
  authResetUser: { limit: 5, windowMs: 600_000 },
  authResetGlobal: { limit: 90, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitOptions>;

/**
 * Hashes sensitive identifiers (such as canonical email addresses or client IPs)
 * with SHA-256 before storing rate-limit bucket keys in PostgreSQL/memory so PII
 * is never persisted in `public.api_rate_limits`.
 */
export function hashRateLimitIdentifier(rawIdentifier: string): string {
  return createHash("sha256")
    .update(rawIdentifier.trim().toLowerCase())
    .digest("hex")
    .slice(0, 32);
}

/**
 * Extracts a client network partition ONLY from platform-verified, non-spoofable
 * edge headers (`x-vercel-forwarded-for` when `VERCEL=1`, or `cf-connecting-ip`
 * when `CF_PAGES=1` / `CF_WARP_TAG_NAME` is active).
 *
 * Security invariant (`SEC-06` / `SEC-10`):
 * - Arbitrary client-supplied `X-Forwarded-For` / `X-Real-IP` / `X-NF-*` headers
 *   are NEVER trusted when not behind a verified edge runtime, so attackers
 *   cannot bypass limits by rotating spoofed headers or frame other IPs.
 * - Returns `null` when no verified platform IP exists so callers pair per-user /
 *   per-account keys with a high-ceiling global surge guard rather than collapsing
 *   all anonymous users into a low-threshold shared `"unknown"` bucket.
 */
export function resolveVerifiedPlatformIpKey(
  headersLike: Pick<Headers, "get"> | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!headersLike) return null;

  if (env.VERCEL === "1") {
    const vercelIp = headersLike
      .get("x-vercel-forwarded-for")
      ?.split(",")[0]
      ?.trim();
    if (vercelIp) {
      return hashRateLimitIdentifier(vercelIp);
    }
  }

  if (env.CF_PAGES === "1") {
    const cfIp = headersLike.get("cf-connecting-ip")?.trim();
    if (cfIp) {
      return hashRateLimitIdentifier(cfIp);
    }
  }

  return null;
}
