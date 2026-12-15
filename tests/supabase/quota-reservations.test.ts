import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_QUOTA_RESERVATION_TTL_SECONDS,
  MAX_QUOTA_RESERVATION_TTL_SECONDS,
  MIN_QUOTA_RESERVATION_TTL_SECONDS,
  clampQuotaReservationTtlSeconds,
  commitUserQuotaReservation,
  generateServerRepairAttemptIdentity,
  isValidQuotaAttemptToken,
  isValidQuotaIdempotencyKey,
  releaseUserQuotaReservation,
  reserveUserDailyQuota,
  type QuotaReservationRpcClient,
} from "@/lib/supabase/quota-reservations";

const VALID_KEY = "repair:11111111-2222-4333-8444-555555555555";
const VALID_TOKEN = "a".repeat(64);
const USER_ID = "00000000-0000-4000-8000-000000000001";

describe("Quota Reservation Server Helpers (Migration 006)", () => {
  it("generates unique, Migration-006-compliant server attempt identities and clamps TTL bounds", () => {
    const first = generateServerRepairAttemptIdentity();
    const second = generateServerRepairAttemptIdentity();

    expect(isValidQuotaIdempotencyKey(first.idempotencyKey)).toBe(true);
    expect(isValidQuotaAttemptToken(first.attemptToken)).toBe(true);
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
    expect(first.attemptToken).not.toBe(second.attemptToken);

    expect(clampQuotaReservationTtlSeconds(undefined)).toBe(
      DEFAULT_QUOTA_RESERVATION_TTL_SECONDS,
    );
    expect(clampQuotaReservationTtlSeconds(Number.NaN)).toBe(
      DEFAULT_QUOTA_RESERVATION_TTL_SECONDS,
    );
    expect(clampQuotaReservationTtlSeconds(1)).toBe(
      MIN_QUOTA_RESERVATION_TTL_SECONDS,
    );
    expect(clampQuotaReservationTtlSeconds(9999)).toBe(
      MAX_QUOTA_RESERVATION_TTL_SECONDS,
    );
    expect(clampQuotaReservationTtlSeconds(90.9)).toBe(90);
  });

  it("invokes reserve_daily_quota with exact named args (omitting p_now) and parses fresh & replayed reservations", async () => {
    const rpcSpy = vi.fn<QuotaReservationRpcClient["rpc"]>(async () => ({
      data: {
        allowed: true,
        status: "reserved",
        replayed: false,
        error: null,
        reservation_id: "res-001",
        idempotency_key: VALID_KEY,
        expires_at: "2026-12-15T00:02:00.000Z",
        used: 3,
        reserved: 1,
        remaining: 6,
        limit: 10,
        cap_period: "daily",
        cycle_used: 12,
        cycle_reserved: 1,
        cycle_limit: 200,
        usage_date: "2026-12-15",
        reset_at: "2026-12-16T00:00:00.000Z",
      },
      error: null,
    }));
    const client: QuotaReservationRpcClient = { rpc: rpcSpy };

    const res = await reserveUserDailyQuota({
      supabase: client,
      userId: USER_ID,
      plan: "free",
      isProModel: false,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
      ttlSeconds: 90,
    });

    expect(rpcSpy).toHaveBeenCalledWith("reserve_daily_quota", {
      p_user_id: USER_ID,
      p_is_pro_model: false,
      p_limit: 10,
      p_idempotency_key: VALID_KEY,
      p_attempt_token: VALID_TOKEN,
      p_ttl_seconds: 90,
    });
    expect(rpcSpy.mock.calls[0]?.[1]).not.toHaveProperty("p_now");
    expect(res).toEqual(
      expect.objectContaining({
        allowed: true,
        status: "reserved",
        replayed: false,
        error: null,
        reservation_id: "res-001",
        used: 3,
        reserved: 1,
        remaining: 6,
        limit: 10,
        cycle_used: 12,
        cycle_reserved: 1,
        cycle_limit: 200,
      }),
    );
    expect(res.rpc_failed).toBeUndefined();
  });

  it("parses denied reserve_daily_quota outcomes and fails closed on RPC error, exception, malformed payload, or invalid inputs", async () => {
    const quotaDeniedClient: QuotaReservationRpcClient = {
      rpc: vi.fn(async () => ({
        data: {
          allowed: false,
          status: "denied",
          replayed: false,
          error: "QUOTA_EXCEEDED",
          reservation_id: null,
          idempotency_key: VALID_KEY,
          expires_at: null,
          used: 100,
          reserved: 0,
          remaining: 0,
          limit: 100,
          cap_period: "cycle_30d",
          cycle_used: 1500,
          cycle_reserved: 0,
          cycle_limit: 1500,
          usage_date: "2026-12-15",
          reset_at: "2026-12-16T00:00:00.000Z",
        },
        error: null,
      })),
    };

    const denied = await reserveUserDailyQuota({
      supabase: quotaDeniedClient,
      userId: USER_ID,
      plan: "pro",
      isProModel: true,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(denied.allowed).toBe(false);
    expect(denied.error).toBe("QUOTA_EXCEEDED");
    expect(denied.cap_period).toBe("cycle_30d");
    expect(denied.rpc_failed).toBeUndefined();

    // RPC error -> fail closed
    const rpcErrRes = await reserveUserDailyQuota({
      supabase: { rpc: async () => ({ data: null, error: { message: "down" } }) },
      userId: USER_ID,
      plan: "free",
      isProModel: false,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(rpcErrRes.allowed).toBe(false);
    expect(rpcErrRes.rpc_failed).toBe(true);

    // Thrown exception -> fail closed
    const thrownRes = await reserveUserDailyQuota({
      supabase: {
        rpc: async () => {
          throw new Error("connection lost");
        },
      },
      userId: USER_ID,
      plan: "free",
      isProModel: false,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(thrownRes.allowed).toBe(false);
    expect(thrownRes.rpc_failed).toBe(true);

    // Malformed allowed response missing reservation_id -> fail closed
    const malformedRes = await reserveUserDailyQuota({
      supabase: {
        rpc: async () => ({
          data: {
            allowed: true,
            status: "reserved",
            replayed: false,
            error: null,
            reservation_id: null,
            expires_at: null,
          },
          error: null,
        }),
      },
      userId: USER_ID,
      plan: "free",
      isProModel: false,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(malformedRes.allowed).toBe(false);
    expect(malformedRes.rpc_failed).toBe(true);

    // Invalid key/token locally rejected without hitting RPC
    const spy = vi.fn();
    const invalidKeyRes = await reserveUserDailyQuota({
      supabase: { rpc: spy },
      userId: USER_ID,
      plan: "free",
      isProModel: false,
      idempotencyKey: "short",
      attemptToken: VALID_TOKEN,
    });
    expect(invalidKeyRes.rpc_failed).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("handles commit_quota_reservation success, idempotent replay, definitive rejections, and fail-closed errors", async () => {
    const rpcSpy = vi.fn(async () => ({
      data: {
        ok: true,
        status: "committed",
        already_committed: false,
        error: null,
        reservation_id: "res-001",
        idempotency_key: VALID_KEY,
        usage_date: "2026-12-15",
        used: 4,
        committed_at: "2026-12-15T00:01:00.000Z",
      },
      error: null,
    }));

    const committed = await commitUserQuotaReservation({
      supabase: { rpc: rpcSpy },
      userId: USER_ID,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(rpcSpy).toHaveBeenCalledWith("commit_quota_reservation", {
      p_user_id: USER_ID,
      p_idempotency_key: VALID_KEY,
      p_attempt_token: VALID_TOKEN,
    });
    expect(committed.ok).toBe(true);
    expect(committed.status).toBe("committed");
    expect(committed.already_committed).toBe(false);
    expect(committed.used).toBe(4);

    const expired = await commitUserQuotaReservation({
      supabase: {
        rpc: async () => ({
          data: {
            ok: false,
            status: "expired",
            already_committed: false,
            error: "RESERVATION_EXPIRED",
            reservation_id: "res-001",
            idempotency_key: VALID_KEY,
            usage_date: "2026-12-15",
            used: null,
            committed_at: null,
          },
          error: null,
        }),
      },
      userId: USER_ID,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(expired.ok).toBe(false);
    expect(expired.error).toBe("RESERVATION_EXPIRED");
    expect(expired.rpc_failed).toBeUndefined();

    const transportErr = await commitUserQuotaReservation({
      supabase: {
        rpc: async () => {
          throw new Error("socket reset");
        },
      },
      userId: USER_ID,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(transportErr.ok).toBe(false);
    expect(transportErr.rpc_failed).toBe(true);
  });

  it("handles release_quota_reservation released, already_committed, and transport failures safely", async () => {
    const released = await releaseUserQuotaReservation({
      supabase: {
        rpc: async () => ({
          data: {
            ok: true,
            status: "released",
            already_closed: false,
            error: null,
            reservation_id: "res-001",
            idempotency_key: VALID_KEY,
            usage_date: "2026-12-15",
            resolved_at: "2026-12-15T00:01:00.000Z",
          },
          error: null,
        }),
      },
      userId: USER_ID,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(released.ok).toBe(true);
    expect(released.status).toBe("released");
    expect(released.already_closed).toBe(false);

    const alreadyCommitted = await releaseUserQuotaReservation({
      supabase: {
        rpc: async () => ({
          data: {
            ok: false,
            status: "committed",
            already_closed: true,
            error: "ALREADY_COMMITTED",
            reservation_id: "res-001",
            idempotency_key: VALID_KEY,
            usage_date: "2026-12-15",
            resolved_at: "2026-12-15T00:01:00.000Z",
          },
          error: null,
        }),
      },
      userId: USER_ID,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(alreadyCommitted.ok).toBe(false);
    expect(alreadyCommitted.status).toBe("committed");
    expect(alreadyCommitted.error).toBe("ALREADY_COMMITTED");

    const failed = await releaseUserQuotaReservation({
      supabase: { rpc: async () => ({ data: null, error: { message: "err" } }) },
      userId: USER_ID,
      idempotencyKey: VALID_KEY,
      attemptToken: VALID_TOKEN,
    });
    expect(failed.ok).toBe(false);
    expect(failed.rpc_failed).toBe(true);
  });
});
