import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PLAN_LIMITS, computeBucketRemaining } from "@/config/plans";
import type { Database } from "@/lib/supabase/database.types";

const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mockAdminClient(),
}));

vi.mock("@/lib/trialGuard", () => ({
  loadUserTrialSummary: async () => null,
}));

import { loadAccountUsageSnapshot } from "@/lib/supabase/quotas";

const NOW = new Date("2026-12-15T12:00:00.000Z");

interface UsageRow {
  usage_date: string;
  messages_used: number;
  pro_model_messages_used: number;
}

function userClient(plan: "free" | "pro", rows: UsageRow[], usageErr = false) {
  return {
    from: (table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { plan, pro_expires_at: null },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            gte: () => ({
              lte: async () =>
                usageErr
                  ? { data: null, error: { message: "boom" } }
                  : { data: rows, error: null },
            }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient<Database>;
}

function adminWithReservations(
  rows: { is_pro_model: boolean }[] | null,
  seen?: { filters: Array<[string, unknown]> },
) {
  return {
    from: () => ({
      select: () => {
        const chain = {
          eq: (col: string, val: unknown) => {
            seen?.filters.push([col, val]);
            return chain;
          },
          gt: async (col: string, val: unknown) => {
            seen?.filters.push([col, val]);
            return rows
              ? { data: rows, error: null }
              : { data: null, error: { message: "fail" } };
          },
        };
        return chain;
      },
    }),
  };
}

describe("loadAccountUsageSnapshot — 30-day cap & active reservations", () => {
  beforeEach(() => mockAdminClient.mockReset());

  it("reports 30-day exhaustion as remaining 0 even when today's daily cap has room", async () => {
    mockAdminClient.mockReturnValue(null);
    const cap = PLAN_LIMITS.free.fastCycleLimit;
    const rows: UsageRow[] = [
      {
        usage_date: "2026-11-20",
        messages_used: cap - 2,
        pro_model_messages_used: 0,
      },
      {
        usage_date: "2026-12-15",
        messages_used: 2,
        pro_model_messages_used: 0,
      },
    ];
    const snap = await loadAccountUsageSnapshot({
      supabase: userClient("free", rows),
      userId: "u1",
      userEmail: null,
      now: NOW,
    });
    expect(snap.fastModels.used).toBe(2);
    expect(snap.fastModels.cycleUsed).toBe(cap);
    expect(snap.fastModels.cycleLimit).toBe(cap);
    expect(snap.fastModels.remaining).toBe(0);
  });

  it("ignores usage outside the rolling 30-day window", async () => {
    mockAdminClient.mockReturnValue(null);
    const snap = await loadAccountUsageSnapshot({
      supabase: userClient("free", [
        {
          usage_date: "2026-12-15",
          messages_used: 1,
          pro_model_messages_used: 0,
        },
      ]),
      userId: "u1",
      userEmail: null,
      now: NOW,
    });
    expect(snap.fastModels.cycleUsed).toBe(1);
    expect(snap.fastModels.remaining).toBe(PLAN_LIMITS.free.fastDailyLimit - 1);
  });

  it("subtracts active reservations (per bucket) from remaining", async () => {
    const seen = { filters: [] as Array<[string, unknown]> };
    mockAdminClient.mockReturnValue(
      adminWithReservations(
        [
          { is_pro_model: false },
          { is_pro_model: false },
          { is_pro_model: true },
        ],
        seen,
      ),
    );
    const snap = await loadAccountUsageSnapshot({
      supabase: userClient("pro", [
        {
          usage_date: "2026-12-15",
          messages_used: 3,
          pro_model_messages_used: 1,
        },
      ]),
      userId: "u2",
      userEmail: null,
      now: NOW,
    });
    expect(snap.fastModels.reserved).toBe(2);
    expect(snap.fastModels.cycleReserved).toBe(2);
    expect(snap.proModels.reserved).toBe(1);
    expect(snap.fastModels.remaining).toBe(
      computeBucketRemaining({
        used: 3,
        limit: PLAN_LIMITS.pro.fastDailyLimit,
        reserved: 2,
        cycleUsed: 3,
        cycleLimit: PLAN_LIMITS.pro.fastCycleLimit,
        cycleReserved: 2,
      }),
    );
    expect(snap.fastModels.remaining).toBeLessThan(
      PLAN_LIMITS.pro.fastDailyLimit - 3,
    );
    expect(seen.filters).toContainEqual(["status", "reserved"]);
    expect(seen.filters).toContainEqual(["expires_at", NOW.toISOString()]);
  });

  it("defaults reservations to 0 when admin client is unavailable or the query fails", async () => {
    for (const admin of [null, adminWithReservations(null)]) {
      mockAdminClient.mockReturnValue(admin);
      const snap = await loadAccountUsageSnapshot({
        supabase: userClient("free", []),
        userId: "u3",
        userEmail: null,
        now: NOW,
      });
      expect(snap.fastModels.reserved).toBe(0);
      expect(snap.fastModels.remaining).toBe(PLAN_LIMITS.free.fastDailyLimit);
    }
    mockAdminClient.mockReturnValue({
      from: () => {
        throw new Error("admin boom");
      },
    });
    const snap = await loadAccountUsageSnapshot({
      supabase: userClient("free", []),
      userId: "u3",
      userEmail: null,
      now: NOW,
    });
    expect(snap.proModels.reserved).toBe(0);
  });
});

describe("computeBucketRemaining", () => {
  it("takes the tighter of daily and 30-day capacity, floored at 0", () => {
    expect(
      computeBucketRemaining({
        used: 1,
        limit: 10,
        reserved: 0,
        cycleUsed: 195,
        cycleLimit: 200,
        cycleReserved: 0,
      }),
    ).toBe(5);
    expect(
      computeBucketRemaining({
        used: 9,
        limit: 10,
        reserved: 5,
        cycleUsed: 0,
        cycleLimit: 200,
        cycleReserved: 5,
      }),
    ).toBe(0);
  });
});
