import { NextResponse, type NextRequest } from "next/server";

import {
  buildRateLimitHeaders,
  checkDistributedRateLimit,
} from "@/lib/security/rate-limit";
import { generatePhotonRedeemCodeBatch } from "@/lib/security/redeem-codegen";
import { requireAdminAuth } from "@/lib/supabase/auth-guard";
import {
  adminGenerateCodesSchema,
  adminPatchCodeSchema,
} from "@/lib/validation/billing";

export async function GET() {
  const adminAuth = await requireAdminAuth();
  if (!adminAuth.ok) return adminAuth.response;

  const { user, adminSupabase } = adminAuth;
  const rateDecision = await checkDistributedRateLimit(`admin:codes:get:${user.id}`, {
    limit: 60,
    windowMs: 60_000,
  });
  const rateHeaders = buildRateLimitHeaders(rateDecision);
  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many admin requests.",
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      },
      { status: 429, headers: rateHeaders },
    );
  }

  const { data, error } = await adminSupabase
    .from("redeem_codes")
    .select(
      "id, code, duration_days, max_uses, uses_count, is_active, expires_at, created_by, created_at, note",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    return NextResponse.json(
      {
        error: "DB_READ_FAILED",
        message:
          "Could not load redeem codes. Ensure Migration 003 has been applied.",
      },
      { status: 500, headers: rateHeaders },
    );
  }

  return NextResponse.json(
    { codes: data ?? [] },
    {
      status: 200,
      headers: {
        ...rateHeaders,
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function POST(request: NextRequest) {
  const adminAuth = await requireAdminAuth();
  if (!adminAuth.ok) return adminAuth.response;

  const { user, adminSupabase } = adminAuth;
  const rateDecision = await checkDistributedRateLimit(`admin:codes:create:${user.id}`, {
    limit: 20,
    windowMs: 60_000,
  });
  const rateHeaders = buildRateLimitHeaders(rateDecision);
  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many code generation requests.",
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      },
      { status: 429, headers: rateHeaders },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400, headers: rateHeaders },
    );
  }

  const parsed = adminGenerateCodesSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid code parameters.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const { count, durationDays, maxUses, expiresAt, note } = parsed.data;
  const generatedCodes = generatePhotonRedeemCodeBatch(count);

  const rowsToInsert = generatedCodes.map((code) => ({
    code,
    duration_days: durationDays,
    max_uses: maxUses,
    uses_count: 0,
    is_active: true,
    expires_at: expiresAt ?? null,
    created_by: user.id,
    note: note && note.length > 0 ? note : null,
  }));

  const { data, error } = await adminSupabase
    .from("redeem_codes")
    .insert(rowsToInsert)
    .select(
      "id, code, duration_days, max_uses, uses_count, is_active, expires_at, created_by, created_at, note",
    );

  if (error || !data) {
    return NextResponse.json(
      {
        error: "DB_WRITE_FAILED",
        message:
          "Failed to persist generated redeem codes. Ensure Migration 003 is applied.",
      },
      { status: 500, headers: rateHeaders },
    );
  }

  return NextResponse.json(
    { codes: data },
    { status: 201, headers: rateHeaders },
  );
}

export async function PATCH(request: NextRequest) {
  const adminAuth = await requireAdminAuth();
  if (!adminAuth.ok) return adminAuth.response;

  const { user, adminSupabase } = adminAuth;
  const rateDecision = await checkDistributedRateLimit(`admin:codes:patch:${user.id}`, {
    limit: 40,
    windowMs: 60_000,
  });
  const rateHeaders = buildRateLimitHeaders(rateDecision);
  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many admin update requests.",
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      },
      { status: 429, headers: rateHeaders },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400, headers: rateHeaders },
    );
  }

  const parsed = adminPatchCodeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid update payload.",
      },
      { status: 400, headers: rateHeaders },
    );
  }

  const { id, isActive } = parsed.data;
  const { data, error } = await adminSupabase
    .from("redeem_codes")
    .update({ is_active: isActive })
    .eq("id", id)
    .select(
      "id, code, duration_days, max_uses, uses_count, is_active, expires_at, created_by, created_at, note",
    )
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: "DB_WRITE_FAILED", message: "Failed to update redeem code." },
      { status: 500, headers: rateHeaders },
    );
  }

  return NextResponse.json({ code: data }, { status: 200, headers: rateHeaders });
}
