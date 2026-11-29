import { NextResponse } from "next/server";

import {
  buildRateLimitHeaders,
  checkDistributedRateLimit,
} from "@/lib/security/rate-limit";
import { requireApiAuth } from "@/lib/supabase/auth-guard";
import { loadAccountUsageSnapshot } from "@/lib/supabase/quotas";

export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;
  const rateDecision = await checkDistributedRateLimit(`usage:user:${user.id}`, {
    limit: 60,
    windowMs: 60_000,
  });
  const rateHeaders = buildRateLimitHeaders(rateDecision);

  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many usage refresh requests. Please wait a moment.",
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      },
      { status: 429, headers: rateHeaders },
    );
  }

  const snapshot = await loadAccountUsageSnapshot({
    supabase,
    userId: user.id,
    userEmail: user.email,
  });

  return NextResponse.json(snapshot, {
    status: 200,
    headers: {
      ...rateHeaders,
      "Cache-Control": "no-store",
    },
  });
}
