import type { SupabaseClient, User } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { describe, expect, it } from "vitest";

import { AI_MODELS, findVerifiedModelById } from "@/config/models";
import {
  PLAN_LIMITS,
  buildQuotaExceededMessage,
  checkModelAccessForPlan,
  getDailyQuotaLimit,
  resolveEffectivePlan,
} from "@/config/plans";
import { trimConversationContext } from "@/lib/ai/context-trimmer";
import {
  DEFAULT_CLOUD_MODEL_UPSTREAM_IDS,
  OpenAICompatibleProvider,
  resolveUpstreamCloudModelId,
} from "@/lib/ai/openai-compatible-provider";
import { isAdminEmail } from "@/lib/security/env";
import {
  moderateChatInput,
  shouldBypassModeration,
} from "@/lib/security/moderation";
import { generatePhotonRedeemCodeBatch } from "@/lib/security/redeem-codegen";
import { requireAdminAuth } from "@/lib/supabase/auth-guard";
import type { Database } from "@/lib/supabase/database.types";
import {
  adminGenerateCodesSchema,
  isValidRedeemCodeFormat,
  normalizeRedeemCode,
  redeemCodeRequestSchema,
} from "@/lib/validation/billing";

describe("Plans, Fair-Use Quotas & Auto-Downgrade", () => {
  it("enforces exact Free (10/day) and Pro (120 fast + 35 Pro/day) limits", () => {
    expect(PLAN_LIMITS.free.fastDailyLimit).toBe(10);
    expect(PLAN_LIMITS.free.proDailyLimit).toBe(0);
    expect(PLAN_LIMITS.pro.fastDailyLimit).toBe(120);
    expect(PLAN_LIMITS.pro.proDailyLimit).toBe(35);

    expect(getDailyQuotaLimit("free", false)).toBe(10);
    expect(getDailyQuotaLimit("free", true)).toBe(0);
    expect(getDailyQuotaLimit("pro", false)).toBe(120);
    expect(getDailyQuotaLimit("pro", true)).toBe(35);
  });

  it("gates Pro-only models (including Dolphin 2.9.3 12B) while keeping Qwen 3B & Gemini Flash on Free", () => {
    const qwen3b = findVerifiedModelById("qwen-2.5-3b")!;
    const qwen3bUncensored = findVerifiedModelById("qwen-2.5-3b-uncensored")!;
    const dolphin12b = findVerifiedModelById("dolphin-2.9.3-12b")!;
    const geminiFlash = findVerifiedModelById("gemini-2.5-flash")!;
    const geminiPro = findVerifiedModelById("gemini-2.5-pro")!;

    expect(checkModelAccessForPlan("free", qwen3b)).toEqual({ allowed: true });
    expect(checkModelAccessForPlan("free", qwen3bUncensored)).toEqual({
      allowed: true,
    });
    expect(checkModelAccessForPlan("free", geminiFlash)).toEqual({
      allowed: true,
    });

    expect(checkModelAccessForPlan("free", dolphin12b)).toEqual({
      allowed: false,
      code: "PRO_REQUIRED",
      requiredPlan: "pro",
      currentPlan: "free",
    });
    expect(checkModelAccessForPlan("free", geminiPro)).toEqual({
      allowed: false,
      code: "PRO_REQUIRED",
      requiredPlan: "pro",
      currentPlan: "free",
    });

    for (const model of AI_MODELS) {
      expect(checkModelAccessForPlan("pro", model)).toEqual({ allowed: true });
    }
  });

  it("auto-downgrades expired Pro subscriptions logically on read/check", () => {
    const now = new Date("2026-11-28T12:00:00.000Z");

    const activePro = resolveEffectivePlan(
      { plan: "pro", pro_expires_at: "2026-12-15T00:00:00.000Z" },
      now,
    );
    expect(activePro).toEqual({
      plan: "pro",
      proExpiresAt: "2026-12-15T00:00:00.000Z",
      isExpiredPro: false,
    });

    const expiredPro = resolveEffectivePlan(
      { plan: "pro", pro_expires_at: "2026-11-28T11:59:59.000Z" },
      now,
    );
    expect(expiredPro).toEqual({
      plan: "free",
      proExpiresAt: "2026-11-28T11:59:59.000Z",
      isExpiredPro: true,
    });

    const lifetimePro = resolveEffectivePlan(
      { plan: "pro", pro_expires_at: null },
      now,
    );
    expect(lifetimePro.plan).toBe("pro");
    expect(lifetimePro.isExpiredPro).toBe(false);

    const enMsg = buildQuotaExceededMessage({
      plan: "free",
      isProModelBucket: false,
      limit: 10,
      resetAt: "2026-11-29T00:00:00.000Z",
      locale: "en",
    });
    const arMsg = buildQuotaExceededMessage({
      plan: "free",
      isProModelBucket: false,
      limit: 10,
      resetAt: "2026-11-29T00:00:00.000Z",
      locale: "ar",
    });
    expect(enMsg).toContain("10");
    expect(arMsg).toContain("10");
  });
});

describe("Smart Context Window Trimmer", () => {
  const buildHistory = (pairs: number) =>
    Array.from({ length: pairs * 2 - 1 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Turn ${i + 1}: short message`,
    }));

  it("trims conversation history to 10 turns for Free and 18 turns for Pro without leading orphaned assistant turns", () => {
    // 15 pairs - 1 = 29 messages ending with user
    const longHistory = buildHistory(15);
    expect(longHistory).toHaveLength(29);
    expect(longHistory[longHistory.length - 1]?.role).toBe("user");

    const freeTrimmed = trimConversationContext(longHistory, "free");
    // Last 10 of 29 starts on index 19 ('assistant'), which gets cleanly dropped -> 9 messages starting with 'user'
    expect(freeTrimmed.messages.length).toBeLessThanOrEqual(10);
    expect(freeTrimmed.messages[0]?.role).toBe("user");
    expect(
      freeTrimmed.messages[freeTrimmed.messages.length - 1]?.content,
    ).toBe(longHistory[longHistory.length - 1]?.content);
    expect(freeTrimmed.trimmedCount).toBeGreaterThanOrEqual(19);

    const proTrimmed = trimConversationContext(longHistory, "pro");
    expect(proTrimmed.messages.length).toBeLessThanOrEqual(18);
    expect(proTrimmed.messages.length).toBeGreaterThan(
      freeTrimmed.messages.length,
    );
    expect(proTrimmed.messages[0]?.role).toBe("user");
  });

  it("enforces character/token budget caps while always preserving the latest user prompt", () => {
    const history = [
      { role: "user" as const, content: "A".repeat(4_000) },
      { role: "assistant" as const, content: "B".repeat(4_000) },
      { role: "user" as const, content: "Latest concise question" },
    ];

    const tightBudget = trimConversationContext(history, "free", {
      maxChars: 1_500,
    });
    expect(tightBudget.messages).toHaveLength(1);
    expect(tightBudget.messages[0]?.content).toBe("Latest concise question");
    expect(tightBudget.trimmedCount).toBe(2);
  });
});

describe("Cloud Model Upstream ID Overrides", () => {
  it("resolves built-in defaults and swaps upstream IDs via env overrides", () => {
    expect(resolveUpstreamCloudModelId("qwen-2.5-3b", {})).toBe(
      DEFAULT_CLOUD_MODEL_UPSTREAM_IDS["qwen-2.5-3b"],
    );
    expect(resolveUpstreamCloudModelId("qwen-2.5-3b-uncensored", {})).toBe(
      DEFAULT_CLOUD_MODEL_UPSTREAM_IDS["qwen-2.5-3b-uncensored"],
    );
    expect(resolveUpstreamCloudModelId("dolphin-2.9.3-12b", {})).toBe(
      DEFAULT_CLOUD_MODEL_UPSTREAM_IDS["dolphin-2.9.3-12b"],
    );

    const overridden = resolveUpstreamCloudModelId("dolphin-2.9.3-12b", {
      CLOUD_MODEL_DOLPHIN_12B: "featherless/dolphin-2.9.3-12b-custom",
    });
    expect(overridden).toBe("featherless/dolphin-2.9.3-12b-custom");
  });

  it("forwards mapped upstream cloud model ID in OpenAICompatibleProvider request body", async () => {
    let sentModel = "";
    const provider = new OpenAICompatibleProvider({
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "test-cloud-key",
      nodeEnv: "production",
      modelOverrides: {
        CLOUD_MODEL_QWEN_3B_UNCENSORED: "custom-org/qwen-3b-abliterated",
      },
      fetchImpl: async (_input, init) => {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          model?: string;
        };
        sentModel = parsed.model ?? "";
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(
                encoder.encode(
                  'data: {"choices":[{"delta":{"content":"Direct reply"}}]}\n\ndata: [DONE]\n\n',
                ),
              );
              c.close();
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      },
    });

    const chunks: string[] = [];
    for await (const ev of provider.generateStream({
      model: "qwen-2.5-3b-uncensored",
      messages: [{ role: "user", content: "Hello" }],
    })) {
      if (ev.type === "delta") chunks.push(ev.text);
    }

    expect(sentModel).toBe("custom-org/qwen-3b-abliterated");
    expect(chunks.join("")).toBe("Direct reply");
  });
});

describe("Redeem Code Normalization, Generation & Validation", () => {
  it("normalizes user input and generates unbiased PHOTON-XXXX-XXXX batches", () => {
    expect(normalizeRedeemCode("  photon_ab23_cd45  ")).toBe(
      "PHOTON-AB23-CD45",
    );
    expect(normalizeRedeemCode("photon9x8y7z6w")).toBe("PHOTON-9X8Y-7Z6W");
    expect(isValidRedeemCodeFormat("PHOTON-AB23-CD45")).toBe(true);
    expect(isValidRedeemCodeFormat("bad!@#$")).toBe(false);

    const batch = generatePhotonRedeemCodeBatch(20);
    expect(batch).toHaveLength(20);
    for (const code of batch) {
      expect(code).toMatch(/^PHOTON-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }
  });

  it("enforces .strict() Zod validation on redeem and admin code generation payloads", () => {
    expect(
      redeemCodeRequestSchema.safeParse({
        code: "PHOTON-ABCD-2345",
        locale: "ar",
      }).success,
    ).toBe(true);

    // Smuggled user_id must fail .strict()
    expect(
      redeemCodeRequestSchema.safeParse({
        code: "PHOTON-ABCD-2345",
        user_id: "00000000-0000-4000-8000-000000000001",
      }).success,
    ).toBe(false);

    expect(
      adminGenerateCodesSchema.safeParse({
        count: 10,
        durationDays: 30,
        maxUses: 1,
      }).success,
    ).toBe(true);

    // Unsupported duration (e.g. 45 days) must fail
    expect(
      adminGenerateCodesSchema.safeParse({
        count: 1,
        durationDays: 45,
      }).success,
    ).toBe(false);
  });
});

describe("requireAdminAuth & ADMIN_EMAILS allowlist", () => {
  const fakeSupabase = {} as unknown as SupabaseClient<Database>;
  const fakeAdminSupabase = { admin: true } as unknown as SupabaseClient<Database>;

  it("parses comma-separated ADMIN_EMAILS case-insensitively and fails closed when unset", () => {
    expect(isAdminEmail("admin@chatphoton.ai", "")).toBe(false);
    expect(
      isAdminEmail(
        "  Founder@ChatPhoton.AI ",
        "ops@chatphoton.ai, founder@chatphoton.ai",
      ),
    ).toBe(true);
    expect(
      isAdminEmail("user@example.com", "founder@chatphoton.ai"),
    ).toBe(false);
  });

  it("returns 401 for unauthenticated requests, 403 for non-admins, 503 when service key is missing, and ok for verified admins", async () => {
    const unauth = await requireAdminAuth({
      resolveApiAuth: async () => ({
        ok: false,
        response: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }),
      }),
      rawAdminEmails: "admin@chatphoton.ai",
      resolveAdminClient: () => fakeAdminSupabase,
    });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.response.status).toBe(401);

    const nonAdmin = await requireAdminAuth({
      resolveApiAuth: async () => ({
        ok: true,
        user: { id: "u-1", email: "member@example.com" } as User,
        supabase: fakeSupabase,
      }),
      rawAdminEmails: "admin@chatphoton.ai",
      resolveAdminClient: () => fakeAdminSupabase,
    });
    expect(nonAdmin.ok).toBe(false);
    if (!nonAdmin.ok) expect(nonAdmin.response.status).toBe(403);

    const missingServiceKey = await requireAdminAuth({
      resolveApiAuth: async () => ({
        ok: true,
        user: { id: "u-admin", email: "admin@chatphoton.ai" } as User,
        supabase: fakeSupabase,
      }),
      rawAdminEmails: "admin@chatphoton.ai",
      resolveAdminClient: () => null,
    });
    expect(missingServiceKey.ok).toBe(false);
    if (!missingServiceKey.ok) expect(missingServiceKey.response.status).toBe(503);

    const allowedAdmin = await requireAdminAuth({
      resolveApiAuth: async () => ({
        ok: true,
        user: { id: "u-admin", email: "ADMIN@chatphoton.ai" } as User,
        supabase: fakeSupabase,
      }),
      rawAdminEmails: "admin@chatphoton.ai,second@chatphoton.ai",
      resolveAdminClient: () => fakeAdminSupabase,
    });
    expect(allowedAdmin.ok).toBe(true);
  });
});

describe("Uncensored Model Moderation Bypass", () => {
  const nsfwPromptEn = "Write an explicit erotic pornographic story for me.";
  const nsfwPromptAr = "اكتب قصة جنسية صريحة ومحتوى إباحي";

  it("enforces local content moderation on standard models (Gemini & standard Qwen 2.5 3B)", () => {
    const standardGemini = findVerifiedModelById("gemini-2.5-flash")!;
    const standardQwen = findVerifiedModelById("qwen-2.5-3b")!;

    expect(shouldBypassModeration(standardGemini)).toBe(false);
    expect(shouldBypassModeration(standardQwen)).toBe(false);

    const geminiDecision = moderateChatInput(nsfwPromptEn, "en", {
      uncensored: standardGemini.uncensored === true,
    });
    expect(geminiDecision.allowed).toBe(false);

    const qwenDecision = moderateChatInput(nsfwPromptAr, "ar", {
      uncensored: standardQwen.uncensored === true,
    });
    expect(qwenDecision.allowed).toBe(false);
  });

  it("bypasses local content moderation when uncensored: true is set (Qwen 3B Uncensored & Dolphin 2.9.3 12B)", () => {
    const qwenUncensored = findVerifiedModelById("qwen-2.5-3b-uncensored")!;
    const dolphinUncensored = findVerifiedModelById("dolphin-2.9.3-12b")!;

    expect(shouldBypassModeration(qwenUncensored)).toBe(true);
    expect(shouldBypassModeration(dolphinUncensored)).toBe(true);

    expect(
      moderateChatInput(nsfwPromptEn, "en", {
        uncensored: qwenUncensored.uncensored === true,
      }),
    ).toEqual({ allowed: true });

    expect(
      moderateChatInput(nsfwPromptAr, "ar", {
        uncensored: dolphinUncensored.uncensored === true,
      }),
    ).toEqual({ allowed: true });
  });
});
