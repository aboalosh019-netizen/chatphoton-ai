import "server-only";

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Lease duration (in seconds) granted on initial acquisition and each heartbeat renewal.
 * Short enough so hard serverless crashes self-heal within 60s, while active streams
 * renew smoothly in the background via `STREAM_LOCK_HEARTBEAT_INTERVAL_MS`.
 */
export const DEFAULT_STREAM_LOCK_TTL_SECONDS = 60;

/**
 * Background lease renewal cadence while an SSE stream remains open.
 */
export const STREAM_LOCK_HEARTBEAT_INTERVAL_MS = 20_000;

/**
 * Hard upper ceiling on total automatic heartbeat renewals for a single stream
 * so a hung upstream socket can never renew a user's lock indefinitely.
 */
export const MAX_STREAM_LOCK_LIFETIME_MS = 5 * 60_000;

const MIN_TTL_SECONDS = 10;
const MAX_TTL_SECONDS = 300;
const MAX_MEMORY_LOCKS = 5_000;

export interface StreamLockRpcClient {
  rpc: (
    fn:
      | "acquire_chat_stream_lock"
      | "refresh_chat_stream_lock"
      | "release_chat_stream_lock",
    params: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

export interface ChatStreamLockHandle {
  readonly userId: string;
  readonly lockToken: string;
  readonly backend: "db" | "memory";
  readonly expiresAt: string;
  refresh: () => Promise<boolean>;
  release: () => Promise<void>;
}

export type StreamLockFailureReason = "busy" | "unavailable";

export type AcquireChatStreamLockResult =
  | {
      readonly acquired: true;
      readonly handle: ChatStreamLockHandle;
    }
  | {
      readonly acquired: false;
      readonly retryAfterSeconds: number;
      readonly reason?: StreamLockFailureReason;
    };

export interface AcquireChatStreamLockOptions {
  readonly userId: string;
  readonly supabase?: SupabaseClient<Database> | StreamLockRpcClient | null;
  readonly adminClient?: StreamLockRpcClient | null;
  readonly ttlSeconds?: number;
  readonly heartbeatIntervalMs?: number;
  readonly maxLifetimeMs?: number;
  readonly enableHeartbeat?: boolean;
  readonly requireDistributed?: boolean;
}

interface MemoryStreamLease {
  readonly lockToken: string;
  expiresAtMs: number;
}

const memoryLocks = new Map<string, MemoryStreamLease>();

function clampTtlSeconds(ttlSeconds?: number): number {
  const raw = ttlSeconds ?? DEFAULT_STREAM_LOCK_TTL_SECONDS;
  if (!Number.isFinite(raw)) return DEFAULT_STREAM_LOCK_TTL_SECONDS;
  return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, Math.floor(raw)));
}

function pruneExpiredMemoryLocks(nowMs: number): void {
  if (memoryLocks.size <= MAX_MEMORY_LOCKS) return;
  for (const [uid, lease] of memoryLocks) {
    if (lease.expiresAtMs <= nowMs) {
      memoryLocks.delete(uid);
    }
  }
}

export function acquireMemoryStreamLock(
  userId: string,
  lockToken: string,
  ttlSeconds: number = DEFAULT_STREAM_LOCK_TTL_SECONDS,
  nowMs: number = Date.now(),
): {
  readonly acquired: boolean;
  readonly expiresAt: string;
  readonly retryAfterSeconds: number;
} {
  pruneExpiredMemoryLocks(nowMs);
  const clampedTtl = clampTtlSeconds(ttlSeconds);
  const existing = memoryLocks.get(userId);

  if (existing && existing.expiresAtMs > nowMs) {
    const retryAfterSeconds = Math.max(
      1,
      Math.min(clampedTtl, Math.ceil((existing.expiresAtMs - nowMs) / 1_000)),
    );
    return {
      acquired: false,
      expiresAt: new Date(existing.expiresAtMs).toISOString(),
      retryAfterSeconds,
    };
  }

  const expiresAtMs = nowMs + clampedTtl * 1_000;
  memoryLocks.set(userId, { lockToken, expiresAtMs });
  return {
    acquired: true,
    expiresAt: new Date(expiresAtMs).toISOString(),
    retryAfterSeconds: 0,
  };
}

export function refreshMemoryStreamLock(
  userId: string,
  lockToken: string,
  ttlSeconds: number = DEFAULT_STREAM_LOCK_TTL_SECONDS,
  nowMs: number = Date.now(),
): boolean {
  const existing = memoryLocks.get(userId);
  if (
    !existing ||
    existing.lockToken !== lockToken ||
    existing.expiresAtMs <= nowMs
  ) {
    return false;
  }

  const clampedTtl = clampTtlSeconds(ttlSeconds);
  existing.expiresAtMs = Math.max(
    existing.expiresAtMs,
    nowMs + clampedTtl * 1_000,
  );
  return true;
}

export function releaseMemoryStreamLock(
  userId: string,
  lockToken: string,
): boolean {
  const existing = memoryLocks.get(userId);
  if (!existing || existing.lockToken !== lockToken) {
    return false;
  }
  memoryLocks.delete(userId);
  return true;
}

export function resetMemoryStreamLocksForTests(): void {
  memoryLocks.clear();
}

async function tryRpcAcquire(
  client: StreamLockRpcClient,
  userId: string,
  lockToken: string,
  ttlSeconds: number,
): Promise<
  | {
      readonly ok: true;
      readonly acquired: boolean;
      readonly expiresAt: string;
      readonly retryAfterSeconds: number;
    }
  | { readonly ok: false }
> {
  try {
    const { data, error } = await client.rpc("acquire_chat_stream_lock", {
      p_user_id: userId,
      p_lock_token: lockToken,
      p_ttl_seconds: ttlSeconds,
    });

    if (error || !data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false };
    }

    const row = data as Record<string, unknown>;
    if (typeof row.acquired !== "boolean") {
      return { ok: false };
    }

    const fallbackExpires = new Date(
      Date.now() + ttlSeconds * 1_000,
    ).toISOString();

    return {
      ok: true,
      acquired: row.acquired,
      expiresAt:
        typeof row.expires_at === "string" ? row.expires_at : fallbackExpires,
      retryAfterSeconds:
        typeof row.retry_after_seconds === "number" &&
        row.retry_after_seconds > 0
          ? Math.ceil(row.retry_after_seconds)
          : row.acquired
            ? 0
            : Math.min(ttlSeconds, 5),
    };
  } catch {
    return { ok: false };
  }
}

function buildLockHandle(params: {
  readonly userId: string;
  readonly lockToken: string;
  readonly backend: "db" | "memory";
  readonly expiresAt: string;
  readonly ttlSeconds: number;
  readonly heartbeatIntervalMs: number;
  readonly maxLifetimeMs: number;
  readonly enableHeartbeat: boolean;
  readonly dbClient?: StreamLockRpcClient;
}): ChatStreamLockHandle {
  const startedAtMs = Date.now();
  let released = false;
  let inFlightRefresh: Promise<boolean> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  const stopHeartbeat = () => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const refresh = async (): Promise<boolean> => {
    if (released) return false;
    if (Date.now() - startedAtMs >= params.maxLifetimeMs) {
      stopHeartbeat();
      return false;
    }

    const runRefresh = async (): Promise<boolean> => {
      if (released) return false;
      if (params.backend === "memory" || !params.dbClient) {
        return refreshMemoryStreamLock(
          params.userId,
          params.lockToken,
          params.ttlSeconds,
        );
      }

      try {
        const { data, error } = await params.dbClient.rpc(
          "refresh_chat_stream_lock",
          {
            p_user_id: params.userId,
            p_lock_token: params.lockToken,
            p_ttl_seconds: params.ttlSeconds,
          },
        );
        if (error || !data || typeof data !== "object" || Array.isArray(data)) {
          return false;
        }
        return (data as Record<string, unknown>).refreshed === true;
      } catch {
        return false;
      }
    };

    const refreshPromise = runRefresh().finally(() => {
      if (inFlightRefresh === refreshPromise) {
        inFlightRefresh = null;
      }
    });
    inFlightRefresh = refreshPromise;
    return refreshPromise;
  };

  const release = async (): Promise<void> => {
    if (released) return;
    released = true;
    stopHeartbeat();

    if (inFlightRefresh) {
      try {
        await inFlightRefresh;
      } catch {
        // Ignore refresh errors prior to final token-verified delete.
      }
    }

    if (params.backend === "memory" || !params.dbClient) {
      releaseMemoryStreamLock(params.userId, params.lockToken);
      return;
    }

    try {
      await params.dbClient.rpc("release_chat_stream_lock", {
        p_user_id: params.userId,
        p_lock_token: params.lockToken,
      });
    } catch {
      // Never throw inside stream teardown; TTL guarantees bounded self-healing.
    }
  };

  if (params.enableHeartbeat && params.heartbeatIntervalMs > 0) {
    heartbeatTimer = setInterval(() => {
      void refresh();
    }, params.heartbeatIntervalMs);
    heartbeatTimer.unref?.();
  }

  return {
    userId: params.userId,
    lockToken: params.lockToken,
    backend: params.backend,
    expiresAt: params.expiresAt,
    refresh,
    release,
  };
}

/**
 * Acquires an exclusive, per-user distributed stream concurrency lock (max 1 active
 * AI response stream per user at any moment across tabs, devices, and serverless nodes).
 *
 * Resolution order:
 *   1. Supabase `service_role` admin client (`acquire_chat_stream_lock` RPC)
 *   2. Authenticated Supabase session client (`acquire_chat_stream_lock` RPC)
 *   3. Process-local in-memory lease fallback (local dev / unapplied Migration 005)
 */
export async function acquireChatStreamLock(
  options: AcquireChatStreamLockOptions,
): Promise<AcquireChatStreamLockResult> {
  const userId = options.userId.trim();
  if (!userId) {
    return { acquired: false, retryAfterSeconds: 5 };
  }

  const ttlSeconds = clampTtlSeconds(options.ttlSeconds);
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? STREAM_LOCK_HEARTBEAT_INTERVAL_MS;
  const maxLifetimeMs = options.maxLifetimeMs ?? MAX_STREAM_LOCK_LIFETIME_MS;
  const enableHeartbeat = options.enableHeartbeat ?? true;
  const lockToken = `${randomUUID()}-${randomUUID()}`;

  const candidateClients: StreamLockRpcClient[] = [];
  const resolvedAdmin =
    options.adminClient !== undefined
      ? options.adminClient
      : (createSupabaseAdminClient() as unknown as StreamLockRpcClient | null);

  if (resolvedAdmin && typeof resolvedAdmin.rpc === "function") {
    candidateClients.push(resolvedAdmin);
  }
  if (
    options.supabase &&
    typeof (options.supabase as StreamLockRpcClient).rpc === "function"
  ) {
    candidateClients.push(options.supabase as unknown as StreamLockRpcClient);
  }

  for (const rpcClient of candidateClients) {
    const rpcDecision = await tryRpcAcquire(
      rpcClient,
      userId,
      lockToken,
      ttlSeconds,
    );
    if (rpcDecision.ok) {
      if (!rpcDecision.acquired) {
        return {
          acquired: false,
          retryAfterSeconds: rpcDecision.retryAfterSeconds,
          ...(options.requireDistributed ? { reason: "busy" as const } : {}),
        };
      }

      return {
        acquired: true,
        handle: buildLockHandle({
          userId,
          lockToken,
          backend: "db",
          expiresAt: rpcDecision.expiresAt,
          ttlSeconds,
          heartbeatIntervalMs,
          maxLifetimeMs,
          enableHeartbeat,
          dbClient: rpcClient,
        }),
      };
    }
  }

  if (options.requireDistributed) {
    return {
      acquired: false,
      retryAfterSeconds: 5,
      reason: "unavailable",
    };
  }

  // Fallback when Migration 005 RPC has not yet been applied in a local environment.
  const memDecision = acquireMemoryStreamLock(userId, lockToken, ttlSeconds);
  if (!memDecision.acquired) {
    return {
      acquired: false,
      retryAfterSeconds: memDecision.retryAfterSeconds,
    };
  }

  return {
    acquired: true,
    handle: buildLockHandle({
      userId,
      lockToken,
      backend: "memory",
      expiresAt: memDecision.expiresAt,
      ttlSeconds,
      heartbeatIntervalMs,
      maxLifetimeMs,
      enableHeartbeat,
    }),
  };
}
