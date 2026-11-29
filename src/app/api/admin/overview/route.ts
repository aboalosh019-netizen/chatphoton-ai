import { NextResponse } from "next/server";

import { getCurrentUtcDateKey } from "@/config/plans";
import {
  buildRateLimitHeaders,
  checkDistributedRateLimit,
} from "@/lib/security/rate-limit";
import { requireAdminAuth } from "@/lib/supabase/auth-guard";

export async function GET() {
  const adminAuth = await requireAdminAuth();
  if (!adminAuth.ok) return adminAuth.response;

  const { user, adminSupabase } = adminAuth;

  const rateDecision = await checkDistributedRateLimit(`admin:overview:${user.id}`, {
    limit: 40,
    windowMs: 60_000,
  });
  const rateHeaders = buildRateLimitHeaders(rateDecision);
  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many admin overview requests.",
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      },
      { status: 429, headers: rateHeaders },
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const todayUtc = getCurrentUtcDateKey(now);

  const [
    totalUsersRes,
    proProfilesRes,
    todayUsageRes,
    codesRes,
  ] = await Promise.all([
    adminSupabase
      .from("profiles")
      .select("id", { count: "exact", head: true }),
    adminSupabase
      .from("profiles")
      .select("id, display_name, plan, pro_expires_at, created_at")
      .eq("plan", "pro")
      .order("pro_expires_at", { ascending: false })
      .limit(100),
    adminSupabase
      .from("daily_usage")
      .select("user_id, messages_used, pro_model_messages_used")
      .eq("usage_date", todayUtc),
    adminSupabase
      .from("redeem_codes")
      .select("id, uses_count, max_uses, is_active, expires_at")
      .eq("is_active", true),
  ]);

  const totalUsers = totalUsersRes.count ?? 0;

  const activeProSubscribers = (proProfilesRes.data ?? []).filter((row) => {
    if (!row.pro_expires_at) return true;
    const ts = Date.parse(row.pro_expires_at);
    return !Number.isNaN(ts) && ts > now.getTime();
  });

  let todayFastMessages = 0;
  let todayProMessages = 0;
  for (const row of todayUsageRes.data ?? []) {
    todayFastMessages += row.messages_used ?? 0;
    todayProMessages += row.pro_model_messages_used ?? 0;
  }

  const activeRedeemCodes = (codesRes.data ?? []).filter((code) => {
    if (!code.is_active) return false;
    if (code.uses_count >= code.max_uses) return false;
    if (code.expires_at && Date.parse(code.expires_at) <= now.getTime()) {
      return false;
    }
    return true;
  }).length;

  return NextResponse.json(
    {
      generatedAt: nowIso,
      usageDate: todayUtc,
      stats: {
        totalUsers,
        activeProUsers: activeProSubscribers.length,
        todayFastMessages,
        todayProMessages,
        todayTotalMessages: todayFastMessages + todayProMessages,
        activeRedeemCodes,
      },
      recentProSubscribers: activeProSubscribers.slice(0, 15).map((sub) => ({
        id: sub.id,
        displayName: sub.display_name,
        proExpiresAt: sub.pro_expires_at,
        createdAt: sub.created_at,
      })),
    },
    {
      status: 200,
      headers: {
        ...rateHeaders,
        "Cache-Control": "no-store",
      },
    },
  );
}
