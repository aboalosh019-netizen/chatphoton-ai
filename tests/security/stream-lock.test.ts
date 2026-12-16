import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MODEL_ID } from "@/config/models";
import type { GenerateStreamOptions, StreamEvent } from "@/lib/ai/types";
import { parseChatSseStream } from "@/lib/chat/sse";
import { isConfigured } from "@/lib/security/env";
import { resetRateLimitBucketsForTests } from "@/lib/security/rate-limit";
import {
  acquireChatStreamLock,
  acquireMemoryStreamLock,
  refreshMemoryStreamLock,
  releaseMemoryStreamLock,
  resetMemoryStreamLocksForTests,
  type StreamLockRpcClient,
} from "@/lib/security/stream-lock";

/**
 * Simulates PostgreSQL `public.active_chat_streams` atomic RPC semantics
 * across multiple distributed serverless instances sharing one database.
 */
function createFakeDistributedLockDb() {
  const rows = new Map<
    string,
    { lockToken: string; expiresAtMs: number; updatedAtMs: number }
  >();
  let nowMs = 1_700_000_000_000;

  const client: StreamLockRpcClient = {
    async rpc(fn, params) {
      const userId = String(params.p_user_id ?? "");
      const token = String(params.p_lock_token ?? "").trim();
      const rawTtl = Number(params.p_ttl_seconds ?? 60);
      const ttlSec = Math.min(300, Math.max(10, Math.floor(rawTtl)));

      if (fn === "acquire_chat_stream_lock") {
        const existing = rows.get(userId);
        if (existing && existing.expiresAtMs > nowMs) {
          const retryAfter = Math.max(
            1,
            Math.min(ttlSec, Math.ceil((existing.expiresAtMs - nowMs) / 1_000)),
          );
          return {
            data: {
              acquired: false,
              expires_at: new Date(existing.expiresAtMs).toISOString(),
              retry_after_seconds: retryAfter,
            },
            error: null,
          };
        }

        const expiresAtMs = nowMs + ttlSec * 1_000;
        rows.set(userId, {
          lockToken: token,
          expiresAtMs,
          updatedAtMs: nowMs,
        });
        return {
          data: {
            acquired: true,
            expires_at: new Date(expiresAtMs).toISOString(),
            retry_after_seconds: 0,
          },
          error: null,
        };
      }

      if (fn === "refresh_chat_stream_lock") {
        const existing = rows.get(userId);
        if (
          !existing ||
          existing.lockToken !== token ||
          existing.expiresAtMs <= nowMs
        ) {
          return { data: { refreshed: false }, error: null };
        }
        existing.expiresAtMs = Math.max(
          existing.expiresAtMs,
          nowMs + ttlSec * 1_000,
        );
        existing.updatedAtMs = nowMs;
        return {
          data: {
            refreshed: true,
            expires_at: new Date(existing.expiresAtMs).toISOString(),
          },
          error: null,
        };
      }

      if (fn === "release_chat_stream_lock") {
        const existing = rows.get(userId);
        if (!existing || existing.lockToken !== token) {
          return { data: { released: false }, error: null };
        }
        rows.delete(userId);
        return { data: { released: true }, error: null };
      }

      return { data: null, error: { message: "Unknown RPC" } };
    },
  };

  return {
    client,
    rows,
    advanceMs(deltaMs: number) {
      nowMs += deltaMs;
    },
  };
}

describe("Distributed per-user stream concurrency lock (unit)", () => {
  beforeEach(() => {
    resetMemoryStreamLocksForTests();
  });

  afterEach(() => {
    resetMemoryStreamLocksForTests();
    vi.restoreAllMocks();
  });

  it("blocks parallel streams for the same user across distributed instances while permitting other users", async () => {
    const fakeDb = createFakeDistributedLockDb();
    const userA = "11111111-1111-4111-8111-111111111111";
    const userB = "22222222-2222-4222-8222-222222222222";

    const firstA = await acquireChatStreamLock({
      userId: userA,
      adminClient: fakeDb.client,
      ttlSeconds: 60,
      enableHeartbeat: false,
    });
    expect(firstA.acquired).toBe(true);

    // Tab 2 / Instance 2 attempting parallel stream for User A -> blocked!
    const parallelA = await acquireChatStreamLock({
      userId: userA,
      adminClient: fakeDb.client,
      ttlSeconds: 60,
      enableHeartbeat: false,
    });
    expect(parallelA).toEqual({
      acquired: false,
      retryAfterSeconds: 60,
    });

    // Independent User B can stream concurrently without interference
    const firstB = await acquireChatStreamLock({
      userId: userB,
      adminClient: fakeDb.client,
      ttlSeconds: 60,
      enableHeartbeat: false,
    });
    expect(firstB.acquired).toBe(true);

    if (firstA.acquired) {
      await firstA.handle.release();
      // Idempotent second release must be safe
      await firstA.handle.release();
    }

    // Immediately after release, User A can start a new stream
    const nextA = await acquireChatStreamLock({
      userId: userA,
      adminClient: fakeDb.client,
      ttlSeconds: 60,
      enableHeartbeat: false,
    });
    expect(nextA.acquired).toBe(true);

    if (nextA.acquired) await nextA.handle.release();
    if (firstB.acquired) await firstB.handle.release();
  });

  it("self-heals expired stale locks after TTL and prevents stale tokens from releasing a newer stream's lock", async () => {
    const fakeDb = createFakeDistributedLockDb();
    const userId = "33333333-3333-4333-8333-333333333333";

    const crashedStream = await acquireChatStreamLock({
      userId,
      adminClient: fakeDb.client,
      ttlSeconds: 30,
      enableHeartbeat: false,
    });
    expect(crashedStream.acquired).toBe(true);

    // Advance 31 seconds past TTL without calling release()
    fakeDb.advanceMs(31_000);

    const recoveredStream = await acquireChatStreamLock({
      userId,
      adminClient: fakeDb.client,
      ttlSeconds: 30,
      enableHeartbeat: false,
    });
    expect(recoveredStream.acquired).toBe(true);

    // If the old zombie stream wakes up late and calls release(), it MUST NOT drop `recoveredStream`'s lock!
    if (crashedStream.acquired) {
      await crashedStream.handle.release();
    }

    const intruderAttempt = await acquireChatStreamLock({
      userId,
      adminClient: fakeDb.client,
      ttlSeconds: 30,
      enableHeartbeat: false,
    });
    expect(intruderAttempt.acquired).toBe(false);

    if (recoveredStream.acquired) {
      await recoveredStream.handle.release();
    }
  });

  it("extends active leases via refresh() and enforces token verification on memory locks", () => {
    const userId = "44444444-4444-4444-8444-444444444444";
    const acq = acquireMemoryStreamLock(userId, "secret-token-alpha-123456", 20, 1_000);
    expect(acq.acquired).toBe(true);

    // Wrong token cannot refresh or release
    expect(refreshMemoryStreamLock(userId, "wrong-token-000000000", 20, 5_000)).toBe(
      false,
    );
    expect(releaseMemoryStreamLock(userId, "wrong-token-000000000")).toBe(false);

    // Owner token extends lease
    expect(
      refreshMemoryStreamLock(userId, "secret-token-alpha-123456", 20, 15_000),
    ).toBe(true);

    // At t=25s (past initial 21s expiry, within renewed 35s expiry), lock is still held
    const blocked = acquireMemoryStreamLock(userId, "second-token-beta-123456", 20, 25_000);
    expect(blocked.acquired).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(10);

    // Owner releases cleanly
    expect(releaseMemoryStreamLock(userId, "secret-token-alpha-123456")).toBe(true);
    expect(
      acquireMemoryStreamLock(userId, "second-token-beta-123456", 20, 25_000)
        .acquired,
    ).toBe(true);
  });

  it("supports requireDistributed fail-closed semantics without memory fallback while preserving default fallback", async () => {
    const fakeDb = createFakeDistributedLockDb();
    const userId = "55555555-5555-4555-8555-555555555555";

    // 1. RPC success with requireDistributed: true acquires a DB lock
    const acquired = await acquireChatStreamLock({
      userId,
      adminClient: fakeDb.client,
      ttlSeconds: 60,
      enableHeartbeat: false,
      requireDistributed: true,
    });
    expect(acquired.acquired).toBe(true);
    if (acquired.acquired) {
      expect(acquired.handle.backend).toBe("db");
    }

    // 2. Existing DB lock returns busy with retryAfterSeconds
    const busy = await acquireChatStreamLock({
      userId,
      adminClient: fakeDb.client,
      ttlSeconds: 60,
      enableHeartbeat: false,
      requireDistributed: true,
    });
    expect(busy).toEqual({
      acquired: false,
      retryAfterSeconds: 60,
      reason: "busy",
    });

    // 3. Release frees the DB lock cleanly
    if (acquired.acquired) {
      await acquired.handle.release();
    }
    expect(fakeDb.rows.has(userId)).toBe(false);

    // 4. RPC unavailable + requireDistributed: true fails closed with reason: "unavailable" and NO memory lock
    const failingRpcClient: StreamLockRpcClient = {
      async rpc() {
        return { data: null, error: { message: "rpc unavailable" } };
      },
    };
    const unavailable = await acquireChatStreamLock({
      userId,
      adminClient: failingRpcClient,
      supabase: null,
      enableHeartbeat: false,
      requireDistributed: true,
    });
    expect(unavailable).toEqual({
      acquired: false,
      retryAfterSeconds: 5,
      reason: "unavailable",
    });

    // Confirm no in-memory lock was created for this user
    const memProbe = acquireMemoryStreamLock(userId, "probe-token", 60);
    expect(memProbe.acquired).toBe(true);
    expect(releaseMemoryStreamLock(userId, "probe-token")).toBe(true);

    // 5. RPC unavailable + default option (requireDistributed omitted) still preserves memory fallback
    const fallbackLock = await acquireChatStreamLock({
      userId,
      adminClient: failingRpcClient,
      supabase: null,
      enableHeartbeat: false,
    });
    expect(fallbackLock.acquired).toBe(true);
    if (fallbackLock.acquired) {
      expect(fallbackLock.handle.backend).toBe("memory");
      await fallbackLock.handle.release();
    }
  });
});

// ---------------------------------------------------------------------------
// Integration tests for POST /api/chat concurrency lock enforcement
// ---------------------------------------------------------------------------

const mockRequireApiAuth = vi.fn();
const mockResolveModelProvider = vi.fn();
const mockVerifyUserAccess = vi.fn();
const mockLoadUserEffectivePlan = vi.fn();
const mockConsumeUserDailyQuota = vi.fn();

vi.mock("@/lib/supabase/auth-guard", () => ({
  requireApiAuth: (...args: unknown[]) => mockRequireApiAuth(...args),
}));

vi.mock("@/lib/ai/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/registry")>();
  return {
    ...actual,
    resolveModelProvider: (...args: unknown[]) =>
      mockResolveModelProvider(...args),
  };
});

vi.mock("@/lib/trialGuard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/trialGuard")>();
  return {
    ...actual,
    verifyUserAccess: (...args: unknown[]) => mockVerifyUserAccess(...args),
  };
});

vi.mock("@/lib/supabase/quotas", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase/quotas")>();
  return {
    ...actual,
    loadUserEffectivePlan: (...args: unknown[]) =>
      mockLoadUserEffectivePlan(...args),
    consumeUserDailyQuota: (...args: unknown[]) =>
      mockConsumeUserDailyQuota(...args),
  };
});

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function buildMockChatSupabase(lockDb: ReturnType<typeof createFakeDistributedLockDb>) {
  let msgSeq = 0;
  return {
    rpc: lockDb.client.rpc,
    from(table: string) {
      if (table === "conversations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "conv-1111-2222-3333-444444444444",
                    title: "Concurrency Test",
                  },
                  error: null,
                }),
              }),
            }),
          }),
          insert: () => ({
            select: () => ({
              single: async () => ({
                data: {
                  id: "conv-1111-2222-3333-444444444444",
                  title: "Concurrency Test",
                },
                error: null,
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: async () => ({ data: null, error: null }),
            }),
          }),
        };
      }
      if (table === "messages") {
        return {
          insert: () => ({
            select: () => ({
              single: async () => {
                msgSeq += 1;
                return {
                  data: { id: `msg-${msgSeq}` },
                  error: null,
                };
              },
            }),
          }),
        };
      }
      if (table === "user_preferences") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

function buildChatRequest(
  locale: "en" | "ar" = "en",
  signal?: AbortSignal,
): NextRequest {
  return new NextRequest("http://localhost:3000/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: DEFAULT_MODEL_ID,
      messages: [{ role: "user", content: "Hello parallel world!" }],
      locale,
    }),
    ...(signal ? { signal } : {}),
  });
}

describe("POST /api/chat — strict 1-stream-per-user concurrency lock", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    resetRateLimitBucketsForTests();
    resetMemoryStreamLocksForTests();
    mockRequireApiAuth.mockReset();
    mockResolveModelProvider.mockReset();
    mockVerifyUserAccess.mockReset();
    mockLoadUserEffectivePlan.mockReset();
    mockConsumeUserDailyQuota.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects parallel multi-tab POST /api/chat requests with 429 CONCURRENT_STREAM_ACTIVE before burning quota or calling AI, then allows new requests once finished", async () => {
    const lockDb = createFakeDistributedLockDb();
    const mockSupabase = buildMockChatSupabase(lockDb);
    const userId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

    mockRequireApiAuth.mockResolvedValue({
      ok: true,
      user: {
        id: userId,
        email: "tester@chatphoton.ai",
        email_confirmed_at: "2026-01-01T00:00:00Z",
      },
      supabase: mockSupabase,
    });

    mockLoadUserEffectivePlan.mockResolvedValue({
      plan: "free",
      proExpiresAt: null,
      isExpiredPro: false,
    });

    mockVerifyUserAccess.mockResolvedValue({
      allowed: true,
      tier: "free",
      maxTokens: 1024,
      contextWindow: 10,
      maxContextTokens: 4000,
      maxContextChars: 16000,
      maxInputChars: 1000,
      maxImagesPerMessage: 2,
    });

    mockConsumeUserDailyQuota.mockResolvedValue({
      allowed: true,
      used: 1,
      remaining: 9,
      limit: 10,
      usage_date: "2026-12-03",
      reset_at: "2026-12-04T00:00:00.000Z",
      cap_period: "daily",
    });

    const streamStarted = createDeferred();
    const allowStreamFinish = createDeferred();
    let providerCallCount = 0;

    mockResolveModelProvider.mockReturnValue({
      ok: true,
      model: {
        id: DEFAULT_MODEL_ID,
        label: "Gemini 2.5 Flash",
        provider: "gemini",
        tier: "fast",
        minPlan: "free",
      },
      provider: {
        id: "gemini",
        isConfigured: () => true,
        getMissingEnvKeys: () => [],
        async *generateStream(): AsyncGenerator<StreamEvent, void, unknown> {
          providerCallCount += 1;
          yield { type: "delta", text: "Streaming chunk 1... " };
          streamStarted.resolve();
          await allowStreamFinish.promise;
          yield { type: "delta", text: "done!" };
          yield { type: "done", finishReason: "STOP" };
        },
      },
    });

    const { POST } = await import("@/app/api/chat/route");

    // 1. Tab 1 starts an active stream
    const tab1Response = await POST(buildChatRequest("en"));
    expect(tab1Response.status).toBe(200);
    expect(tab1Response.body).not.toBeNull();

    // Wait until Tab 1 is actively mid-stream
    await streamStarted.promise;

    // 2. Tabs 2 & 3 fire parallel requests in EN and AR while Tab 1 is still streaming
    const [tab2Response, tab3Response] = await Promise.all([
      POST(buildChatRequest("en")),
      POST(buildChatRequest("ar")),
    ]);

    expect(tab2Response.status).toBe(429);
    expect(tab2Response.headers.get("Retry-After")).toBeTruthy();
    const tab2Body = (await tab2Response.json()) as {
      error: string;
      message: string;
      retryAfterSeconds: number;
    };
    expect(tab2Body.error).toBe("CONCURRENT_STREAM_ACTIVE");
    expect(tab2Body.message).toContain("currently streaming");
    expect(tab2Body.retryAfterSeconds).toBeGreaterThan(0);

    expect(tab3Response.status).toBe(429);
    const tab3Body = (await tab3Response.json()) as {
      error: string;
      message: string;
    };
    expect(tab3Body.error).toBe("CONCURRENT_STREAM_ACTIVE");
    expect(tab3Body.message).toContain("قيد التوليد");

    // Crucially: Tabs 2 & 3 did NOT burn daily quota or invoke the AI provider!
    expect(mockConsumeUserDailyQuota).toHaveBeenCalledTimes(1);
    expect(providerCallCount).toBe(1);

    // 3. Let Tab 1 finish and drain its SSE body
    allowStreamFinish.resolve();
    const tab1Events = [];
    for await (const ev of parseChatSseStream(tab1Response.body!)) {
      tab1Events.push(ev);
    }
    expect(tab1Events.some((e) => e.type === "done")).toBe(true);

    // 4. Sequential follow-up request after Tab 1 finished succeeds immediately
    const followUpResponse = await POST(buildChatRequest("en"));
    expect(followUpResponse.status).toBe(200);
    const followUpEvents = [];
    for await (const ev of parseChatSseStream(followUpResponse.body!)) {
      followUpEvents.push(ev);
    }
    expect(followUpEvents.some((e) => e.type === "done")).toBe(true);
    expect(providerCallCount).toBe(2);
    expect(mockConsumeUserDailyQuota).toHaveBeenCalledTimes(2);
  });

  it("passes failClosed: true to consumeUserDailyQuota when Supabase is configured and returns 503 QUOTA_UNAVAILABLE on rpc_failed (no provider call)", async () => {
    // Env is cached after first parse, so force "configured" directly.
    const configuredSpy = vi
      .spyOn(isConfigured, "supabase")
      .mockReturnValue(true);
    const lockDb = createFakeDistributedLockDb();
    const userId = "dddddddd-eeee-4fff-8000-000000000002";
    mockRequireApiAuth.mockResolvedValue({
      ok: true,
      user: {
        id: userId,
        email: "failclosed@chatphoton.ai",
        email_confirmed_at: "2026-01-01T00:00:00Z",
      },
      supabase: buildMockChatSupabase(lockDb),
    });
    mockLoadUserEffectivePlan.mockResolvedValue({
      plan: "free",
      proExpiresAt: null,
      isExpiredPro: false,
    });
    mockVerifyUserAccess.mockResolvedValue({
      allowed: true,
      tier: "free",
      maxTokens: 1024,
      contextWindow: 10,
      maxContextTokens: 4000,
      maxContextChars: 16000,
      maxInputChars: 1000,
      maxImagesPerMessage: 2,
    });
    mockConsumeUserDailyQuota.mockResolvedValue({
      allowed: false,
      used: 0,
      remaining: 0,
      limit: 10,
      usage_date: "2026-12-03",
      reset_at: "2026-12-04T00:00:00.000Z",
      cap_period: "daily",
      rpc_failed: true,
    });
    mockResolveModelProvider.mockReturnValue({
      ok: true,
      model: {
        id: DEFAULT_MODEL_ID,
        label: "Gemini 2.5 Flash",
        provider: "gemini",
        tier: "fast",
        minPlan: "free",
      },
      provider: {
        id: "gemini",
        isConfigured: () => true,
        getMissingEnvKeys: () => [],
        async *generateStream(): AsyncGenerator<StreamEvent, void, unknown> {
          throw new Error("provider must not be called");
        },
      },
    });

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(buildChatRequest("en"));

    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe(
      "QUOTA_UNAVAILABLE",
    );
    expect(mockConsumeUserDailyQuota).toHaveBeenCalledWith(
      expect.objectContaining({ failClosed: true }),
    );
    expect(lockDb.rows.has(userId)).toBe(false);
    configuredSpy.mockRestore();
  });

  it("releases the concurrency lock immediately on stream cancellation and on early quota/guard rejection", async () => {
    const lockDb = createFakeDistributedLockDb();
    const mockSupabase = buildMockChatSupabase(lockDb);
    const userId = "cccccccc-dddd-4eee-8fff-000000000001";

    mockRequireApiAuth.mockResolvedValue({
      ok: true,
      user: {
        id: userId,
        email: "cancel-tester@chatphoton.ai",
        email_confirmed_at: "2026-01-01T00:00:00Z",
      },
      supabase: mockSupabase,
    });

    mockLoadUserEffectivePlan.mockResolvedValue({
      plan: "free",
      proExpiresAt: null,
      isExpiredPro: false,
    });

    mockVerifyUserAccess.mockResolvedValue({
      allowed: true,
      tier: "free",
      maxTokens: 1024,
      contextWindow: 10,
      maxContextTokens: 4000,
      maxContextChars: 16000,
      maxInputChars: 1000,
      maxImagesPerMessage: 2,
    });

    // Case A: Early return on QUOTA_EXCEEDED must release lock immediately
    mockConsumeUserDailyQuota.mockResolvedValueOnce({
      allowed: false,
      used: 10,
      remaining: 0,
      limit: 10,
      usage_date: "2026-12-03",
      reset_at: "2026-12-04T00:00:00.000Z",
      cap_period: "daily",
    });

    mockResolveModelProvider.mockReturnValue({
      ok: true,
      model: {
        id: DEFAULT_MODEL_ID,
        label: "Gemini 2.5 Flash",
        provider: "gemini",
        tier: "fast",
        minPlan: "free",
      },
      provider: {
        id: "gemini",
        isConfigured: () => true,
        getMissingEnvKeys: () => [],
        async *generateStream(
          opts: GenerateStreamOptions,
        ): AsyncGenerator<StreamEvent, void, unknown> {
          yield { type: "delta", text: "Partial token" };
          await new Promise<void>((resolve) => {
            if (opts.signal?.aborted) {
              resolve();
              return;
            }
            opts.signal?.addEventListener("abort", () => resolve(), {
              once: true,
            });
          });
        },
      },
    });

    const { POST } = await import("@/app/api/chat/route");

    const quotaRes = await POST(buildChatRequest("en"));
    expect(quotaRes.status).toBe(429);
    const quotaJson = (await quotaRes.json()) as { error: string };
    expect(quotaJson.error).toBe("QUOTA_EXCEEDED");
    expect(lockDb.rows.has(userId)).toBe(false);

    // Case B: Active stream cancelled mid-flight releases lock immediately
    mockConsumeUserDailyQuota.mockResolvedValue({
      allowed: true,
      used: 1,
      remaining: 9,
      limit: 10,
      usage_date: "2026-12-03",
      reset_at: "2026-12-04T00:00:00.000Z",
      cap_period: "daily",
    });

    const liveRes = await POST(buildChatRequest("en"));
    expect(liveRes.status).toBe(200);
    expect(lockDb.rows.has(userId)).toBe(true);

    // Cancel the ReadableStream (simulates Stop button / tab close)
    await liveRes.body!.cancel();
    expect(lockDb.rows.has(userId)).toBe(false);
  });
});

describe("POST /api/chat — Project Builder mode", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    resetRateLimitBucketsForTests();
    resetMemoryStreamLocksForTests();
    mockRequireApiAuth.mockReset();
    mockResolveModelProvider.mockReset();
    mockVerifyUserAccess.mockReset();
    mockLoadUserEffectivePlan.mockReset();
    mockConsumeUserDailyQuota.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function setupMocks(captured: GenerateStreamOptions[]) {
    const lockDb = createFakeDistributedLockDb();
    mockRequireApiAuth.mockResolvedValue({
      ok: true,
      user: {
        id: "aaaaaaaa-bbbb-4ccc-8ddd-000000000777",
        email: "project@chatphoton.ai",
        email_confirmed_at: "2026-01-01T00:00:00Z",
      },
      supabase: buildMockChatSupabase(lockDb),
    });
    mockLoadUserEffectivePlan.mockResolvedValue({
      plan: "free",
      proExpiresAt: null,
      isExpiredPro: false,
    });
    mockVerifyUserAccess.mockResolvedValue({
      allowed: true,
      tier: "free",
      maxTokens: 1024,
      contextWindow: 10,
      maxContextTokens: 4000,
      maxContextChars: 16000,
      maxInputChars: 1000,
      maxImagesPerMessage: 2,
    });
    mockConsumeUserDailyQuota.mockResolvedValue({
      allowed: true,
      used: 1,
      remaining: 9,
      limit: 10,
      usage_date: "2026-12-03",
      reset_at: "2026-12-04T00:00:00.000Z",
      cap_period: "daily",
    });
    mockResolveModelProvider.mockReturnValue({
      ok: true,
      model: { id: DEFAULT_MODEL_ID, label: "Gemini", provider: "gemini", tier: "free" },
      provider: {
        id: "gemini",
        isConfigured: () => true,
        getMissingEnvKeys: () => [],
        async *generateStream(
          options: GenerateStreamOptions,
        ): AsyncGenerator<StreamEvent, void, unknown> {
          captured.push(options);
          yield { type: "delta", text: "" }; // reasoning heartbeat
          yield { type: "delta", text: "<html></html>" };
          yield { type: "done", finishReason: "STOP" };
        },
      },
    });
  }

  const request = (extra: Record<string, unknown>) =>
    new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: DEFAULT_MODEL_ID,
        messages: [{ role: "user", content: "Build a todo app" }],
        ...extra,
      }),
    });

  it("boosts maxOutputTokens server-side only for projectMode, without leaking the budget", async () => {
    const captured: GenerateStreamOptions[] = [];
    setupMocks(captured);
    const { POST } = await import("@/app/api/chat/route");

    const projectRes = await POST(request({ projectMode: true }));
    expect(projectRes.status).toBe(200);
    const raw = await projectRes.text();
    expect(raw).not.toContain("16384");
    expect([...projectRes.headers.values()].join(" ")).not.toContain("16384");
    const deltas = raw.match(/"type":"delta"/g) ?? [];
    expect(deltas).toHaveLength(1); // empty heartbeat delta is dropped
    expect(captured[0]?.maxOutputTokens).toBe(16_384);
    expect(captured[0]?.trustedSystemInstruction).toContain("Project Builder");
    expect(captured[0]?.trustedSystemInstruction).toContain("</html>");
    expect(captured[0]?.trustedSystemInstruction).toContain("Core v1");
    expect(raw).not.toContain("16_384");
    expect(raw).not.toContain("maxOutputTokens");

    const normalRes = await POST(request({}));
    expect(normalRes.status).toBe(200);
    await normalRes.text();
    expect(captured[1]?.maxOutputTokens).toBe(1024);
    expect(captured[1]?.trustedSystemInstruction).toBeUndefined();

    const invalidRes = await POST(request({ projectMode: "yes" }));
    expect(invalidRes.status).toBe(400);
    expect(captured).toHaveLength(2);
  });
});
