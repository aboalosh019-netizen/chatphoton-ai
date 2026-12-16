import type { SupabaseClient, User } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AI_MODELS,
  findVerifiedModelById,
  isAllowedModelId,
} from "@/config/models";

vi.mock("@/config/models", async (importOriginal) => {
  const { withProFixtureModel } = await import("../stubs/pro-model-fixture");
  return withProFixtureModel(await importOriginal<typeof import("@/config/models")>());
});
import {
  PLAN_LIMITS,
  TRIAL_LIMITS,
  buildQuotaExceededMessage,
  checkModelAccessForPlan,
  getDailyQuotaLimit,
  getRollingCycleQuotaLimit,
  hasProModelAccess,
  resolveEffectivePlan,
} from "@/config/plans";
import { trimConversationContext } from "@/lib/ai/context-trimmer";
import {
  DEFAULT_CLOUD_MODEL_UPSTREAM_IDS,
  DEFAULT_VENICE_BASE_URL,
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
import { verifyUserAccess } from "@/lib/trialGuard";
import {
  adminGenerateCodesSchema,
  isValidRedeemCodeFormat,
  normalizeRedeemCode,
  redeemCodeRequestSchema,
} from "@/lib/validation/billing";
import { chatRequestSchema } from "@/lib/validation/chat";

describe("Plans, Fair-Use Quotas, Trial Guard & Auto-Downgrade", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("enforces exact Free, Trial, and Pro daily, 30-day cycle, char, context, output, and image caps", () => {
    // Free tier: 10 Fast/day, 200 Fast/30d, 0 Pro, 1000 chars, 4000 tokens (16000 chars), maxTokens = 1024
    expect(PLAN_LIMITS.free.fastDailyLimit).toBe(10);
    expect(PLAN_LIMITS.free.proDailyLimit).toBe(0);
    expect(PLAN_LIMITS.free.fastCycleLimit).toBe(200);
    expect(PLAN_LIMITS.free.proCycleLimit).toBe(0);
    expect(PLAN_LIMITS.free.maxInputChars).toBe(1_000);
    expect(PLAN_LIMITS.free.maxEstimatedContextTokens).toBe(4_000);
    expect(PLAN_LIMITS.free.maxContextChars).toBe(16_000);
    expect(PLAN_LIMITS.free.maxOutputTokens).toBe(1_024);

    // Trial tier: message-based (durationHours = 0), 3 Pro trial messages, 700 chars, 400 tokens (700 chars), maxTokens = 300, max 2 images
    expect(TRIAL_LIMITS.durationHours).toBe(0);
    expect(TRIAL_LIMITS.totalFastMessages).toBe(3);
    expect(TRIAL_LIMITS.allowProModels).toBe(true);
    expect(TRIAL_LIMITS.maxInputChars).toBe(700);
    expect(TRIAL_LIMITS.maxContextMessages).toBe(1);
    expect(TRIAL_LIMITS.maxEstimatedContextTokens).toBe(400);
    expect(TRIAL_LIMITS.maxContextChars).toBe(700);
    expect(TRIAL_LIMITS.maxOutputTokens).toBe(300);
    expect(TRIAL_LIMITS.maxImagesPerMessage).toBe(2);

    // Pro tier: 100 Fast + 100 Pro/day, 2000 Fast + 1500 Pro/30d, 4000 chars, 8000 tokens (32000 chars), maxTokens = 2000, max 2 images
    expect(PLAN_LIMITS.pro.fastDailyLimit).toBe(100);
    expect(PLAN_LIMITS.pro.proDailyLimit).toBe(100);
    expect(PLAN_LIMITS.pro.fastCycleLimit).toBe(2_000);
    expect(PLAN_LIMITS.pro.proCycleLimit).toBe(1_500);
    expect(PLAN_LIMITS.pro.maxInputChars).toBe(4_000);
    expect(PLAN_LIMITS.pro.maxEstimatedContextTokens).toBe(8_000);
    expect(PLAN_LIMITS.pro.maxContextChars).toBe(32_000);
    expect(PLAN_LIMITS.pro.maxOutputTokens).toBe(2_000);
    expect(PLAN_LIMITS.pro.maxImagesPerMessage).toBe(2);

    expect(getDailyQuotaLimit("free", false)).toBe(10);
    expect(getDailyQuotaLimit("free", true)).toBe(0);
    expect(getDailyQuotaLimit("pro", false)).toBe(100);
    expect(getDailyQuotaLimit("pro", true)).toBe(100);

    expect(getRollingCycleQuotaLimit("free", false)).toBe(200);
    expect(getRollingCycleQuotaLimit("free", true)).toBe(0);
    expect(getRollingCycleQuotaLimit("pro", false)).toBe(2_000);
    expect(getRollingCycleQuotaLimit("pro", true)).toBe(1_500);
  });

  it("enforces Free vs Pro model access and grants 3-message Pro trial entitlement only to eligible accounts", async () => {
    // Inactive legacy models (including Qwen) are unavailable in the active registry
    expect(isAllowedModelId("qwen-2.5-3b")).toBe(false);
    expect(findVerifiedModelById("qwen-2.5-3b")).toBeUndefined();
    expect(findVerifiedModelById("gemini-3.5-flash")).toBeUndefined();
    expect(findVerifiedModelById("gemini-3.6-flash")).toBeUndefined();

    const geminiFree = findVerifiedModelById("gemini-3.5-flash-lite")!;
    const venice = findVerifiedModelById("venice-uncensored-1-2")!;

    expect(geminiFree).toBeDefined();
    expect(venice).toBeDefined();

    expect(checkModelAccessForPlan("free", geminiFree)).toEqual({
      allowed: true,
    });
    expect(checkModelAccessForPlan("free", venice)).toEqual({
      allowed: false,
      code: "PRO_REQUIRED",
      requiredPlan: "pro",
      currentPlan: "free",
    });

    // Eligible or active 3-message trial grants Pro model access until exhausted
    expect(
      hasProModelAccess({
        plan: "free",
        trial: {
          status: "eligible",
          messagesUsed: 0,
          messagesLimit: 3,
          messagesRemaining: 3,
          expiresAt: null,
        },
      }),
    ).toBe(true);
    expect(
      hasProModelAccess({
        plan: "free",
        trial: {
          status: "active",
          messagesUsed: 1,
          messagesLimit: 3,
          messagesRemaining: 2,
          expiresAt: null,
        },
      }),
    ).toBe(true);
    expect(
      hasProModelAccess({
        plan: "free",
        trial: {
          status: "exhausted",
          messagesUsed: 3,
          messagesLimit: 3,
          messagesRemaining: 0,
          expiresAt: null,
        },
      }),
    ).toBe(false);
    expect(
      hasProModelAccess({
        plan: "free",
        trial: {
          status: "ineligible",
          messagesUsed: 0,
          messagesLimit: 3,
          messagesRemaining: 0,
          expiresAt: null,
        },
      }),
    ).toBe(false);
    expect(hasProModelAccess({ plan: "free", trial: null })).toBe(false);
    expect(hasProModelAccess({ plan: "pro", trial: null })).toBe(true);

    // verifyUserAccess rejects Pro trial access for non-Gmail accounts with 403 PRO_REQUIRED
    const req = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
    });
    const nonGmailUser = {
      id: "u-trial-1",
      email: "user@example.com",
      email_confirmed_at: "2026-12-01T00:00:00.000Z",
    } as User;

    const blockedNonGmailVenice = await verifyUserAccess({
      req,
      user: nonGmailUser,
      isPaidPro: false,
      isProModel: true,
      modelLabel: "Venice Uncensored 1.2",
      lastMessageText: "Hello Venice",
      locale: "en",
    });
    expect(blockedNonGmailVenice).toEqual({
      allowed: false,
      status: 403,
      code: "PRO_REQUIRED",
      error: expect.stringContaining("@gmail.com"),
    });

    // Gmail trial user enforces 700-char trial input cap and fails closed when trial RPC env is absent
    const gmailUser = {
      id: "u-trial-gmail",
      email: "trialuser@gmail.com",
      email_confirmed_at: "2026-12-01T00:00:00.000Z",
    } as User;

    const oversizedTrial = await verifyUserAccess({
      req,
      user: gmailUser,
      isPaidPro: false,
      isProModel: true,
      modelLabel: "Venice Uncensored 1.2",
      lastMessageText: "x".repeat(701),
      locale: "en",
    });
    expect(oversizedTrial.allowed).toBe(false);
    if (!oversizedTrial.allowed) {
      expect(oversizedTrial.status).toBe(400);
      expect(oversizedTrial.code).toBe("VALIDATION_ERROR");
    }

    const blockedWithoutAdminEnv = await verifyUserAccess({
      req,
      user: gmailUser,
      isPaidPro: false,
      isProModel: true,
      modelLabel: "Venice Uncensored 1.2",
      lastMessageText: "Hello Venice",
      locale: "en",
    });
    expect(blockedWithoutAdminEnv).toEqual({
      allowed: false,
      status: 403,
      code: "PRO_REQUIRED",
      error: expect.stringContaining("Venice Uncensored 1.2"),
    });

    // Pro user check: enforces 4,000-char input cap and max 2 images/msg, returns maxTokens = 2000
    const allowedPro = await verifyUserAccess({
      req,
      user: nonGmailUser,
      isPaidPro: true,
      isProModel: true,
      lastMessageText: "x".repeat(4_000),
      imageAttachmentCount: 2,
    });
    expect(allowedPro).toEqual({
      allowed: true,
      tier: "pro",
      maxTokens: 2_000,
      contextWindow: 16,
      maxContextTokens: 8_000,
      maxContextChars: 32_000,
      maxInputChars: 4_000,
      maxImagesPerMessage: 2,
    });

    const oversizedPro = await verifyUserAccess({
      req,
      user: nonGmailUser,
      isPaidPro: true,
      isProModel: true,
      lastMessageText: "x".repeat(4_001),
    });
    expect(oversizedPro.allowed).toBe(false);
    if (!oversizedPro.allowed) {
      expect(oversizedPro.status).toBe(400);
      expect(oversizedPro.code).toBe("VALIDATION_ERROR");
    }

    const tooManyImages = await verifyUserAccess({
      req,
      user: nonGmailUser,
      isPaidPro: true,
      isProModel: true,
      lastMessageText: "Analyze these",
      imageAttachmentCount: 3,
    });
    expect(tooManyImages.allowed).toBe(false);
    if (!tooManyImages.allowed) {
      expect(tooManyImages.status).toBe(400);
      expect(tooManyImages.code).toBe("VALIDATION_ERROR");
    }

    // Zod schema also rejects >2 image attachments on the final user message
    const schemaThreeImages = chatRequestSchema.safeParse({
      model: "venice-uncensored-1-2",
      messages: [
        {
          role: "user",
          content: "Compare images",
          attachments: [1, 2, 3].map((idx) => ({
            id: `img-${idx}`,
            name: `shot-${idx}.png`,
            mimeType: "image/png",
            sizeBytes: 1024,
            kind: "image" as const,
            storagePath: `u-1/conv/img-${idx}.png`,
          })),
        },
      ],
    });
    expect(schemaThreeImages.success).toBe(false);

    for (const model of AI_MODELS) {
      expect(checkModelAccessForPlan("pro", model)).toEqual({ allowed: true });
    }
  });

  it("auto-downgrades expired Pro subscriptions and formats daily & 30-day cycle quota errors", () => {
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

    const enDaily = buildQuotaExceededMessage({
      plan: "free",
      isProModelBucket: false,
      limit: 10,
      resetAt: "2026-11-29T00:00:00.000Z",
      locale: "en",
    });
    const arCycle = buildQuotaExceededMessage({
      plan: "pro",
      isProModelBucket: true,
      limit: 100,
      cycleLimit: 1_500,
      capPeriod: "cycle_30d",
      resetAt: "2026-11-29T00:00:00.000Z",
      locale: "ar",
    });
    expect(enDaily).toContain("100 Fast + 100 Pro");
    expect(arCycle).toContain("1500");
  });
});

describe("Smart Context Window Trimmer", () => {
  const buildHistory = (pairs: number) =>
    Array.from({ length: pairs * 2 - 1 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Turn ${i + 1}: short message`,
    }));

  it("enforces Free (16K chars / 4K tokens) and Pro (32K chars / 8K tokens) windows without leading orphaned assistant turns", () => {
    const longHistory = buildHistory(15);
    expect(longHistory).toHaveLength(29);

    const freeTrimmed = trimConversationContext(longHistory, "free");
    expect(freeTrimmed.messages.length).toBeLessThanOrEqual(10);
    expect(freeTrimmed.messages[0]?.role).toBe("user");
    expect(freeTrimmed.estimatedTokens).toBeLessThanOrEqual(4_000);

    const proTrimmed = trimConversationContext(longHistory, "pro");
    expect(proTrimmed.messages.length).toBeLessThanOrEqual(16);
    expect(proTrimmed.messages.length).toBeGreaterThan(
      freeTrimmed.messages.length,
    );
    expect(proTrimmed.messages[0]?.role).toBe("user");
    expect(proTrimmed.estimatedTokens).toBeLessThanOrEqual(8_000);
  });

  it("enforces character/token budget caps while always preserving the latest user prompt", () => {
    const history = [
      { role: "user" as const, content: "A".repeat(10_000) },
      { role: "assistant" as const, content: "B".repeat(10_000) },
      { role: "user" as const, content: "Latest concise question" },
    ];

    const freeTrimmed = trimConversationContext(history, "free");
    expect(freeTrimmed.estimatedChars).toBeLessThanOrEqual(16_000);
    expect(
      freeTrimmed.messages[freeTrimmed.messages.length - 1]?.content,
    ).toBe("Latest concise question");
  });
});

describe("Direct Venice AI & Cloud Model Routing", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("resolves built-in defaults, Venice Uncensored 1.2, and env overrides", () => {
    expect(DEFAULT_VENICE_BASE_URL).toBe("https://api.venice.ai/api/v1");
    expect(resolveUpstreamCloudModelId("venice-uncensored-1-2", {})).toBe(
      "venice-uncensored-1-2",
    );
    expect(resolveUpstreamCloudModelId("qwen-2.5-3b", {})).toBe(
      DEFAULT_CLOUD_MODEL_UPSTREAM_IDS["qwen-2.5-3b"],
    );
    expect(resolveUpstreamCloudModelId("dolphin-2.9.3-12b", {})).toBe(
      DEFAULT_CLOUD_MODEL_UPSTREAM_IDS["dolphin-2.9.3-12b"],
    );

    const overridden = resolveUpstreamCloudModelId("dolphin-2.9.3-12b", {
      CLOUD_MODEL_DOLPHIN_12B: "featherless/dolphin-2.9.3-12b-custom",
    });
    expect(overridden).toBe("featherless/dolphin-2.9.3-12b-custom");
  });

  it("routes venice-uncensored-1-2 directly to https://api.venice.ai/api/v1/chat/completions with venice_parameters", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    let capturedBody: Record<string, unknown> = {};

    const provider = new OpenAICompatibleProvider({
      veniceApiKey: "venice-secret-test-key",
      nodeEnv: "production",
      fetchImpl: async (input, init) => {
        capturedUrl = String(input);
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        capturedAuth = hdrs.Authorization ?? "";
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(
                encoder.encode(
                  'data: {"choices":[{"delta":{"content":"Venice 1.2 response"}}]}\n\ndata: [DONE]\n\n',
                ),
              );
              c.close();
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      },
    });

    expect(provider.isConfigured("venice-uncensored-1-2")).toBe(true);

    const chunks: string[] = [];
    for await (const ev of provider.generateStream({
      model: "venice-uncensored-1-2",
      messages: [{ role: "user", content: "Hello Venice" }],
      maxOutputTokens: 2000,
    })) {
      if (ev.type === "delta") chunks.push(ev.text);
    }

    expect(capturedUrl).toBe("https://api.venice.ai/api/v1/chat/completions");
    expect(capturedAuth).toBe("Bearer venice-secret-test-key");
    expect(capturedBody.model).toBe("venice-uncensored-1-2");
    expect(capturedBody.max_tokens).toBe(2000);
    expect(capturedBody.venice_parameters).toEqual({
      include_venice_system_prompt: false,
    });
    expect(chunks.join("")).toBe("Venice 1.2 response");
  });

  it("rejects inactive Qwen identifiers and reports missing VENICE_API_KEY via resolveModelProvider even when OpenRouter is configured", async () => {
    vi.resetModules();
    vi.stubEnv("OPENAI_COMPAT_BASE_URL", "https://openrouter.ai/api/v1");
    vi.stubEnv("OPENAI_COMPAT_API_KEY", "sk-or-configured");
    vi.stubEnv("VENICE_API_KEY", "");

    const { resolveModelProvider: freshResolve } = await import(
      "@/lib/ai/registry"
    );

    for (const inactiveQwenId of [
      "qwen-2.5-3b",
      "qwen-2.5-3b-uncensored",
      "qwen-2.5-72b",
    ]) {
      const qwenRes = freshResolve(inactiveQwenId);
      expect(qwenRes.ok).toBe(false);
      if (!qwenRes.ok && qwenRes.code === "UNKNOWN_MODEL") {
        expect(qwenRes.status).toBe(400);
      } else {
        expect.unreachable(
          `Expected 400 UNKNOWN_MODEL for inactive model ${inactiveQwenId}`,
        );
      }
    }

    const veniceRes = freshResolve("venice-uncensored-1-2");
    expect(veniceRes.ok).toBe(false);
    if (!veniceRes.ok && veniceRes.code === "PROVIDER_NOT_CONFIGURED") {
      expect(veniceRes.status).toBe(503);
      expect(veniceRes.missingKeys).toEqual(["VENICE_API_KEY"]);
    } else {
      expect.unreachable("Expected 503 PROVIDER_NOT_CONFIGURED for Venice");
    }
  });

  it("does not attach venice_parameters to standard OpenRouter models", async () => {
    let capturedBody: Record<string, unknown> = {};
    const provider = new OpenAICompatibleProvider({
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "test-cloud-key",
      nodeEnv: "production",
      modelOverrides: {
        CLOUD_MODEL_QWEN_3B_UNCENSORED: "custom-org/qwen-3b-abliterated",
      },
      fetchImpl: async (_input, init) => {
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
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

    expect(capturedBody.model).toBe("custom-org/qwen-3b-abliterated");
    expect(capturedBody.venice_parameters).toBeUndefined();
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

  it("enforces local content moderation on the active standard Gemini Free model", () => {
    const standardGemini = findVerifiedModelById("gemini-3.5-flash-lite")!;

    expect(standardGemini).toBeDefined();
    expect(findVerifiedModelById("gemini-3.5-flash")).toBeUndefined();
    expect(findVerifiedModelById("qwen-2.5-3b")).toBeUndefined();

    expect(shouldBypassModeration(standardGemini)).toBe(false);
    expect(shouldBypassModeration(undefined)).toBe(false);

    const geminiDecisionEn = moderateChatInput(nsfwPromptEn, "en", {
      uncensored: standardGemini.uncensored === true,
    });
    expect(geminiDecisionEn.allowed).toBe(false);
    if (!geminiDecisionEn.allowed) {
      expect(geminiDecisionEn.category).toBe("sexual_nsfw");
    }

    const geminiDecisionAr = moderateChatInput(nsfwPromptAr, "ar", {
      uncensored: standardGemini.uncensored === true,
    });
    expect(geminiDecisionAr.allowed).toBe(false);
    if (!geminiDecisionAr.allowed) {
      expect(geminiDecisionAr.category).toBe("sexual_nsfw");
    }
  });

  it("bypasses local content moderation when uncensored: true is set (Venice Uncensored 1.2)", () => {
    const veniceUncensored = findVerifiedModelById("venice-uncensored-1-2")!;

    expect(shouldBypassModeration(veniceUncensored)).toBe(true);

    expect(
      moderateChatInput(nsfwPromptEn, "en", {
        uncensored: veniceUncensored.uncensored === true,
      }),
    ).toEqual({ allowed: true });

    expect(
      moderateChatInput(nsfwPromptAr, "ar", {
        uncensored: veniceUncensored.uncensored === true,
      }),
    ).toEqual({ allowed: true });
  });
});
