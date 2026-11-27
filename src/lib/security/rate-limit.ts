import "server-only";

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
 * Sliding-window server-side API rate limiter (AGENTS.md Rule 3).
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
