import "server-only";

import { randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  getCurrentUtcDateKey,
  getDailyQuotaLimit,
  getNextUtcMidnightIso,
  getRollingCycleQuotaLimit,
  type SubscriptionPlan,
} from "@/config/plans";
import type {
  CommitQuotaReservationErrorCode,
  CommitQuotaReservationRpcResult,
  Database,
  ReleaseQuotaReservationErrorCode,
  ReleaseQuotaReservationRpcResult,
  ReserveDailyQuotaErrorCode,
  ReserveDailyQuotaRpcResult,
} from "@/lib/supabase/database.types";

/**
 * Default reservation lease TTL in seconds (matches Migration 006 default `120`).
 * Bounded in SQL to `[15, 600]` seconds so crashed workers self-heal automatically.
 */
export const DEFAULT_QUOTA_RESERVATION_TTL_SECONDS = 120;
export const MIN_QUOTA_RESERVATION_TTL_SECONDS = 15;
export const MAX_QUOTA_RESERVATION_TTL_SECONDS = 600;

export const MIN_QUOTA_IDEMPOTENCY_KEY_CHARS = 16;
export const MAX_QUOTA_IDEMPOTENCY_KEY_CHARS = 128;
export const QUOTA_IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]+$/;

export const MIN_QUOTA_ATTEMPT_TOKEN_CHARS = 32;
export const MAX_QUOTA_ATTEMPT_TOKEN_CHARS = 128;

export interface QuotaReservationRpcClient {
  rpc: (
    fn:
      | "reserve_daily_quota"
      | "commit_quota_reservation"
      | "release_quota_reservation",
    params: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

const VALID_RESERVE_STATUSES = new Set<ReserveDailyQuotaRpcResult["status"]>([
  "reserved",
  "committed",
  "released",
  "expired",
  "denied",
]);

const VALID_RESERVE_ERRORS = new Set<ReserveDailyQuotaErrorCode>([
  "ATTEMPT_TOKEN_MISMATCH",
  "BUCKET_MISMATCH",
  "ALREADY_COMMITTED",
  "RESERVATION_CLOSED",
  "QUOTA_EXCEEDED",
]);

const VALID_COMMIT_STATUSES = new Set<CommitQuotaReservationRpcResult["status"]>(
  ["committed", "not_found", "token_mismatch", "released", "expired"],
);

const VALID_COMMIT_ERRORS = new Set<CommitQuotaReservationErrorCode>([
  "NOT_FOUND",
  "ATTEMPT_TOKEN_MISMATCH",
  "RESERVATION_RELEASED",
  "RESERVATION_EXPIRED",
]);

const VALID_RELEASE_STATUSES = new Set<
  ReleaseQuotaReservationRpcResult["status"]
>(["released", "expired", "not_found", "token_mismatch", "committed"]);

const VALID_RELEASE_ERRORS = new Set<ReleaseQuotaReservationErrorCode>([
  "NOT_FOUND",
  "ATTEMPT_TOKEN_MISMATCH",
  "ALREADY_COMMITTED",
]);

export function clampQuotaReservationTtlSeconds(ttlSeconds?: number): number {
  const raw = ttlSeconds ?? DEFAULT_QUOTA_RESERVATION_TTL_SECONDS;
  if (!Number.isFinite(raw)) {
    return DEFAULT_QUOTA_RESERVATION_TTL_SECONDS;
  }
  return Math.min(
    MAX_QUOTA_RESERVATION_TTL_SECONDS,
    Math.max(MIN_QUOTA_RESERVATION_TTL_SECONDS, Math.floor(raw)),
  );
}

export function isValidQuotaIdempotencyKey(value: string): boolean {
  return (
    value.length >= MIN_QUOTA_IDEMPOTENCY_KEY_CHARS &&
    value.length <= MAX_QUOTA_IDEMPOTENCY_KEY_CHARS &&
    value === value.trim() &&
    QUOTA_IDEMPOTENCY_KEY_REGEX.test(value)
  );
}

export function isValidQuotaAttemptToken(value: string): boolean {
  return (
    value.length >= MIN_QUOTA_ATTEMPT_TOKEN_CHARS &&
    value.length <= MAX_QUOTA_ATTEMPT_TOKEN_CHARS &&
    value === value.trim()
  );
}

/**
 * Generates a cryptographically strong server-side attempt identity pair
 * compliant with Migration 006 constraints when a caller omits client keys.
 */
export function generateServerRepairAttemptIdentity(): {
  readonly idempotencyKey: string;
  readonly attemptToken: string;
} {
  return {
    idempotencyKey: `repair:${randomUUID()}`,
    attemptToken: randomBytes(32).toString("hex"),
  };
}

function asPlainObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asNonNegativeInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

/**
 * Atomically reserves 1 quota unit via Migration 006 `public.reserve_daily_quota`.
 *
 * Strictly fail-closed: any validation failure, RPC error, thrown exception, or
 * malformed payload returns `{ allowed: false, status: "denied", rpc_failed: true }`
 * and NEVER falls back to process-local memory counters.
 */
export async function reserveUserDailyQuota(params: {
  readonly supabase: SupabaseClient<Database> | QuotaReservationRpcClient;
  readonly userId: string;
  readonly plan: SubscriptionPlan;
  readonly isProModel: boolean;
  readonly idempotencyKey: string;
  readonly attemptToken: string;
  readonly ttlSeconds?: number;
  readonly now?: Date;
}): Promise<ReserveDailyQuotaRpcResult> {
  const now = params.now ?? new Date();
  const limit = getDailyQuotaLimit(params.plan, params.isProModel);
  const cycleLimit = getRollingCycleQuotaLimit(params.plan, params.isProModel);
  const usageDate = getCurrentUtcDateKey(now);
  const resetAt = getNextUtcMidnightIso(now);
  const ttlSeconds = clampQuotaReservationTtlSeconds(params.ttlSeconds);

  const buildFailClosedResult = (): ReserveDailyQuotaRpcResult => ({
    allowed: false,
    status: "denied",
    replayed: false,
    error: null,
    reservation_id: null,
    idempotency_key: params.idempotencyKey,
    expires_at: null,
    used: 0,
    reserved: 0,
    remaining: 0,
    limit,
    cap_period: "daily",
    cycle_used: 0,
    cycle_reserved: 0,
    cycle_limit: cycleLimit,
    usage_date: usageDate,
    reset_at: resetAt,
    rpc_failed: true,
  });

  if (
    !params.userId.trim() ||
    !isValidQuotaIdempotencyKey(params.idempotencyKey) ||
    !isValidQuotaAttemptToken(params.attemptToken)
  ) {
    return buildFailClosedResult();
  }

  let rawData: unknown;
  let rawError: unknown;
  try {
    const rpcClient = params.supabase as unknown as QuotaReservationRpcClient;
    const rpcRes = await rpcClient.rpc("reserve_daily_quota", {
      p_user_id: params.userId,
      p_is_pro_model: params.isProModel,
      p_limit: limit,
      p_idempotency_key: params.idempotencyKey,
      p_attempt_token: params.attemptToken,
      p_ttl_seconds: ttlSeconds,
    });
    rawData = rpcRes.data;
    rawError = rpcRes.error;
  } catch {
    return buildFailClosedResult();
  }

  if (rawError) {
    return buildFailClosedResult();
  }

  const rec = asPlainObject(rawData);
  if (!rec) {
    return buildFailClosedResult();
  }

  if (
    typeof rec.allowed !== "boolean" ||
    typeof rec.replayed !== "boolean" ||
    typeof rec.status !== "string" ||
    !VALID_RESERVE_STATUSES.has(
      rec.status as ReserveDailyQuotaRpcResult["status"],
    )
  ) {
    return buildFailClosedResult();
  }

  const status = rec.status as ReserveDailyQuotaRpcResult["status"];
  const reservationId =
    typeof rec.reservation_id === "string" && rec.reservation_id.trim().length > 0
      ? rec.reservation_id
      : null;
  const expiresAt =
    typeof rec.expires_at === "string" && rec.expires_at.trim().length > 0
      ? rec.expires_at
      : null;

  let errorCode: ReserveDailyQuotaErrorCode | null = null;
  if (rec.error !== null && rec.error !== undefined) {
    if (
      typeof rec.error !== "string" ||
      !VALID_RESERVE_ERRORS.has(rec.error as ReserveDailyQuotaErrorCode)
    ) {
      return buildFailClosedResult();
    }
    errorCode = rec.error as ReserveDailyQuotaErrorCode;
  }

  if (rec.allowed) {
    if (
      status !== "reserved" ||
      !reservationId ||
      !expiresAt ||
      errorCode !== null
    ) {
      return buildFailClosedResult();
    }
  } else if (errorCode === null) {
    return buildFailClosedResult();
  }

  const capPeriod =
    rec.cap_period === "cycle_30d" ? ("cycle_30d" as const) : ("daily" as const);

  return {
    allowed: rec.allowed,
    status,
    replayed: rec.replayed,
    error: errorCode,
    reservation_id: reservationId,
    idempotency_key:
      typeof rec.idempotency_key === "string"
        ? rec.idempotency_key
        : params.idempotencyKey,
    expires_at: expiresAt,
    used: asNonNegativeInt(rec.used, 0),
    reserved: asNonNegativeInt(rec.reserved, 0),
    remaining: asNonNegativeInt(rec.remaining, 0),
    limit: asNonNegativeInt(rec.limit, limit),
    cap_period: capPeriod,
    cycle_used: asNonNegativeInt(rec.cycle_used, 0),
    cycle_reserved: asNonNegativeInt(rec.cycle_reserved, 0),
    cycle_limit: asNonNegativeInt(rec.cycle_limit, cycleLimit),
    usage_date:
      typeof rec.usage_date === "string" ? rec.usage_date : usageDate,
    reset_at: typeof rec.reset_at === "string" ? rec.reset_at : resetAt,
  };
}

/**
 * Atomically commits an active reservation via Migration 006 `public.commit_quota_reservation`.
 *
 * Strictly fail-closed: any transport/RPC error or malformed response returns
 * `{ ok: false, rpc_failed: true }` so the caller does not dispatch upstream or
 * release an ambiguous reservation.
 */
export async function commitUserQuotaReservation(params: {
  readonly supabase: SupabaseClient<Database> | QuotaReservationRpcClient;
  readonly userId: string;
  readonly idempotencyKey: string;
  readonly attemptToken: string;
}): Promise<CommitQuotaReservationRpcResult> {
  const buildFailClosedResult = (): CommitQuotaReservationRpcResult => ({
    ok: false,
    status: "not_found",
    already_committed: false,
    error: null,
    reservation_id: null,
    idempotency_key: params.idempotencyKey,
    usage_date: null,
    used: null,
    committed_at: null,
    rpc_failed: true,
  });

  if (
    !params.userId.trim() ||
    !isValidQuotaIdempotencyKey(params.idempotencyKey) ||
    !isValidQuotaAttemptToken(params.attemptToken)
  ) {
    return buildFailClosedResult();
  }

  let rawData: unknown;
  let rawError: unknown;
  try {
    const rpcClient = params.supabase as unknown as QuotaReservationRpcClient;
    const rpcRes = await rpcClient.rpc("commit_quota_reservation", {
      p_user_id: params.userId,
      p_idempotency_key: params.idempotencyKey,
      p_attempt_token: params.attemptToken,
    });
    rawData = rpcRes.data;
    rawError = rpcRes.error;
  } catch {
    return buildFailClosedResult();
  }

  if (rawError) {
    return buildFailClosedResult();
  }

  const rec = asPlainObject(rawData);
  if (!rec) {
    return buildFailClosedResult();
  }

  if (
    typeof rec.ok !== "boolean" ||
    typeof rec.already_committed !== "boolean" ||
    typeof rec.status !== "string" ||
    !VALID_COMMIT_STATUSES.has(
      rec.status as CommitQuotaReservationRpcResult["status"],
    )
  ) {
    return buildFailClosedResult();
  }

  const status = rec.status as CommitQuotaReservationRpcResult["status"];
  const reservationId =
    typeof rec.reservation_id === "string" && rec.reservation_id.trim().length > 0
      ? rec.reservation_id
      : null;

  let errorCode: CommitQuotaReservationErrorCode | null = null;
  if (rec.error !== null && rec.error !== undefined) {
    if (
      typeof rec.error !== "string" ||
      !VALID_COMMIT_ERRORS.has(rec.error as CommitQuotaReservationErrorCode)
    ) {
      return buildFailClosedResult();
    }
    errorCode = rec.error as CommitQuotaReservationErrorCode;
  }

  if (rec.ok) {
    if (status !== "committed" || !reservationId || errorCode !== null) {
      return buildFailClosedResult();
    }
  } else if (errorCode === null) {
    return buildFailClosedResult();
  }

  return {
    ok: rec.ok,
    status,
    already_committed: rec.already_committed,
    error: errorCode,
    reservation_id: reservationId,
    idempotency_key:
      typeof rec.idempotency_key === "string"
        ? rec.idempotency_key
        : params.idempotencyKey,
    usage_date: typeof rec.usage_date === "string" ? rec.usage_date : null,
    used:
      typeof rec.used === "number" && Number.isFinite(rec.used)
        ? Math.floor(rec.used)
        : null,
    committed_at:
      typeof rec.committed_at === "string" ? rec.committed_at : null,
  };
}

/**
 * Releases an uncommitted reservation via Migration 006 `public.release_quota_reservation`.
 *
 * Committed reservations are terminal in SQL and return `ALREADY_COMMITTED`
 * without refunding quota. Never throws; returns `rpc_failed: true` on transport error.
 */
export async function releaseUserQuotaReservation(params: {
  readonly supabase: SupabaseClient<Database> | QuotaReservationRpcClient;
  readonly userId: string;
  readonly idempotencyKey: string;
  readonly attemptToken: string;
}): Promise<ReleaseQuotaReservationRpcResult> {
  const buildFailClosedResult = (): ReleaseQuotaReservationRpcResult => ({
    ok: false,
    status: "not_found",
    already_closed: false,
    error: null,
    reservation_id: null,
    idempotency_key: params.idempotencyKey,
    usage_date: null,
    resolved_at: null,
    rpc_failed: true,
  });

  if (
    !params.userId.trim() ||
    !isValidQuotaIdempotencyKey(params.idempotencyKey) ||
    !isValidQuotaAttemptToken(params.attemptToken)
  ) {
    return buildFailClosedResult();
  }

  let rawData: unknown;
  let rawError: unknown;
  try {
    const rpcClient = params.supabase as unknown as QuotaReservationRpcClient;
    const rpcRes = await rpcClient.rpc("release_quota_reservation", {
      p_user_id: params.userId,
      p_idempotency_key: params.idempotencyKey,
      p_attempt_token: params.attemptToken,
    });
    rawData = rpcRes.data;
    rawError = rpcRes.error;
  } catch {
    return buildFailClosedResult();
  }

  if (rawError) {
    return buildFailClosedResult();
  }

  const rec = asPlainObject(rawData);
  if (!rec) {
    return buildFailClosedResult();
  }

  if (
    typeof rec.ok !== "boolean" ||
    typeof rec.already_closed !== "boolean" ||
    typeof rec.status !== "string" ||
    !VALID_RELEASE_STATUSES.has(
      rec.status as ReleaseQuotaReservationRpcResult["status"],
    )
  ) {
    return buildFailClosedResult();
  }

  const status = rec.status as ReleaseQuotaReservationRpcResult["status"];
  const reservationId =
    typeof rec.reservation_id === "string" && rec.reservation_id.trim().length > 0
      ? rec.reservation_id
      : null;

  let errorCode: ReleaseQuotaReservationErrorCode | null = null;
  if (rec.error !== null && rec.error !== undefined) {
    if (
      typeof rec.error !== "string" ||
      !VALID_RELEASE_ERRORS.has(rec.error as ReleaseQuotaReservationErrorCode)
    ) {
      return buildFailClosedResult();
    }
    errorCode = rec.error as ReleaseQuotaReservationErrorCode;
  }

  if (rec.ok) {
    if (
      (status !== "released" && status !== "expired") ||
      errorCode !== null
    ) {
      return buildFailClosedResult();
    }
  } else if (errorCode === null) {
    return buildFailClosedResult();
  }

  return {
    ok: rec.ok,
    status,
    already_closed: rec.already_closed,
    error: errorCode,
    reservation_id: reservationId,
    idempotency_key:
      typeof rec.idempotency_key === "string"
        ? rec.idempotency_key
        : params.idempotencyKey,
    usage_date: typeof rec.usage_date === "string" ? rec.usage_date : null,
    resolved_at:
      typeof rec.resolved_at === "string" ? rec.resolved_at : null,
  };
}
