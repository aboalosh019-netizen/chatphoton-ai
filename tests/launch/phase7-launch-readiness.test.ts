import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import nextConfig, { SECURITY_HEADERS } from "../../next.config";
import manifest from "@/app/manifest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

describe("Phase 7 Launch Readiness — GET /api/health", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_COMPAT_BASE_URL", "");
    vi.stubEnv("OPENAI_COMPAT_API_KEY", "");
    vi.stubEnv("VENICE_BASE_URL", "");
    vi.stubEnv("VENICE_API_KEY", "");
    vi.stubEnv("UNLEASHED_BASE_URL", "");
    vi.stubEnv("UNLEASHED_API_KEY", "");
    vi.stubEnv("ADMIN_EMAILS", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 200 with strictly boolean flags when unconfigured", async () => {
    const { GET } = await import("@/app/api/health/route");
    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const body = (await response.json()) as {
      status: string;
      timestamp: string;
      services: Record<string, unknown>;
    };

    expect(body.status).toBe("ok");
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
    expect(body.services).toEqual({
      supabaseConfigured: false,
      geminiConfigured: false,
      cloudModelsConfigured: false,
    });
    expect(typeof body.services.supabaseConfigured).toBe("boolean");
    expect(typeof body.services.geminiConfigured).toBe("boolean");
    expect(typeof body.services.cloudModelsConfigured).toBe("boolean");
  });

  it("reports configured services accurately while leaking zero secret values or URLs", async () => {
    const secretSupabaseUrl = "https://secretprojref999.supabase.co";
    const secretAnonKey = "sb-anon-secret-token-999";
    const secretServiceKey = "sb-service-role-ultra-secret-999";
    const secretGeminiKey = "AIzaSy-super-secret-gemini-999";
    const secretCloudUrl = "https://private-cloud-gateway.example.com/v1";
    const secretCloudKey = "sk-or-super-secret-cloud-999";
    const secretAdminEmail = "hidden-founder-999@chatphoton.ai";

    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", secretSupabaseUrl);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", secretAnonKey);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", secretServiceKey);
    vi.stubEnv("GEMINI_API_KEY", secretGeminiKey);
    vi.stubEnv("OPENAI_COMPAT_BASE_URL", secretCloudUrl);
    vi.stubEnv("OPENAI_COMPAT_API_KEY", secretCloudKey);
    vi.stubEnv("ADMIN_EMAILS", secretAdminEmail);

    const { GET } = await import("@/app/api/health/route");
    const response = await GET();
    const rawText = await response.text();
    const parsed = JSON.parse(rawText) as {
      status: string;
      services: {
        supabaseConfigured: boolean;
        geminiConfigured: boolean;
        cloudModelsConfigured: boolean;
      };
    };

    expect(response.status).toBe(200);
    expect(parsed.status).toBe("ok");
    expect(parsed.services).toEqual({
      supabaseConfigured: true,
      geminiConfigured: true,
      cloudModelsConfigured: true,
    });

    for (const secret of [
      secretSupabaseUrl,
      secretAnonKey,
      secretServiceKey,
      secretGeminiKey,
      secretCloudUrl,
      secretCloudKey,
      secretAdminEmail,
    ]) {
      expect(rawText).not.toContain(secret);
    }
  });
});

describe("Phase 7 Launch Readiness — PWA Manifest, Robots & Sitemap", () => {
  it("generates a valid standalone PWA manifest for ChatPhoton AI", () => {
    const pwa = manifest();
    expect(pwa.name).toBe("ChatPhoton AI");
    expect(pwa.short_name).toBe("ChatPhoton");
    expect(pwa.start_url).toBe("/");
    expect(pwa.display).toBe("standalone");
    expect(pwa.background_color).toBe("#121216");
    expect(pwa.theme_color).toBe("#121216");
    expect(Array.isArray(pwa.icons)).toBe(true);
    expect((pwa.icons ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("disallows /admin, /api/, and /auth/ in robots.txt while allowing public routes", () => {
    const robotsConfig = robots();
    const rules = Array.isArray(robotsConfig.rules)
      ? robotsConfig.rules
      : [robotsConfig.rules];
    const primaryRule = rules[0]!;

    expect(primaryRule.userAgent).toBe("*");
    expect(primaryRule.allow).toContain("/");
    expect(primaryRule.allow).toContain("/pricing");
    expect(primaryRule.allow).toContain("/privacy");
    expect(primaryRule.allow).toContain("/terms");
    expect(primaryRule.disallow).toContain("/admin");
    expect(primaryRule.disallow).toContain("/api/");
    expect(primaryRule.disallow).toContain("/auth/");
    expect(robotsConfig.sitemap).toMatch(/^https?:\/\/.+\/sitemap\.xml$/);
  });

  it("lists /, /pricing, /privacy, and /terms in sitemap.xml without private routes", () => {
    const entries = sitemap();
    const urls = entries.map((entry) => entry.url);

    expect(urls.some((u) => u.endsWith("/"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/pricing"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/privacy"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/terms"))).toBe(true);
    expect(urls.some((u) => u.includes("/admin"))).toBe(false);
    expect(urls.some((u) => u.includes("/api/"))).toBe(false);
  });
});

describe("Phase 7 Launch Readiness — Hardened HTTP Security Headers", () => {
  it("configures nosniff, Referrer-Policy, DENY framing, and Permissions-Policy in next.config.ts", async () => {
    expect(SECURITY_HEADERS.length).toBeGreaterThanOrEqual(4);
    expect(typeof nextConfig.headers).toBe("function");

    const rules = await nextConfig.headers!();
    expect(rules.length).toBeGreaterThanOrEqual(1);

    const headerMap = new Map(
      rules[0]!.headers.map((h) => [h.key.toLowerCase(), h.value]),
    );

    expect(headerMap.get("x-content-type-options")).toBe("nosniff");
    expect(headerMap.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(headerMap.get("x-frame-options")).toBe("DENY");
    expect(headerMap.get("permissions-policy")).toContain("camera=()");
    expect(headerMap.get("permissions-policy")).toContain("microphone=()");
  });
});
