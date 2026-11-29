import "server-only";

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
