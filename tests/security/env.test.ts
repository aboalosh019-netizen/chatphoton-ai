import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_APP_URL,
  DEFAULT_VENICE_BASE_URL,
  EnvValidationError,
  parseEnv,
} from "@/lib/security/env";

const ENV_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_APP_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "GEMINI_API_KEY",
  "VENICE_API_KEY",
  "VENICE_BASE_URL",
] as const;

/** Fresh module instance so the lazy cache does not leak between tests. */
async function loadEnvModule() {
  vi.resetModules();
  return import("@/lib/security/env");
}

describe("parseEnv", () => {
  it("accepts a completely empty environment (build-safe)", () => {
    const env = parseEnv({});
    expect(env.NEXT_PUBLIC_SUPABASE_URL).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.VENICE_API_KEY).toBeUndefined();
    expect(env.VENICE_BASE_URL).toBeUndefined();
    expect(DEFAULT_VENICE_BASE_URL).toBe("https://api.venice.ai/api/v1");
    expect(env.NEXT_PUBLIC_APP_URL).toBe(DEFAULT_APP_URL);
  });

  it("treats empty and whitespace-only strings as missing", () => {
    const env = parseEnv({
      NEXT_PUBLIC_SUPABASE_URL: "",
      GEMINI_API_KEY: "   ",
      NEXT_PUBLIC_APP_URL: "",
    });
    expect(env.NEXT_PUBLIC_SUPABASE_URL).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.VENICE_API_KEY).toBeUndefined();
    expect(env.VENICE_BASE_URL).toBeUndefined();
    expect(DEFAULT_VENICE_BASE_URL).toBe("https://api.venice.ai/api/v1");
    expect(env.NEXT_PUBLIC_APP_URL).toBe(DEFAULT_APP_URL);
  });

  it("parses a fully populated environment", () => {
    const env = parseEnv({
      NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      NEXT_PUBLIC_APP_URL: "https://chatphoton.ai",
      SUPABASE_SERVICE_ROLE_KEY: "service",
      GEMINI_API_KEY: "gemini",
    });
    expect(env).toEqual({
      NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      NEXT_PUBLIC_APP_URL: "https://chatphoton.ai",
      SUPABASE_SERVICE_ROLE_KEY: "service",
      GEMINI_API_KEY: "gemini",
    });
  });

  it("rejects malformed URLs without leaking the value", () => {
    const secretLookingValue = "not-a-url-super-secret-123";
    let caught: unknown;
    try {
      parseEnv({ NEXT_PUBLIC_SUPABASE_URL: secretLookingValue });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EnvValidationError);
    const error = caught as EnvValidationError;
    expect(error.message).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(error.message).not.toContain(secretLookingValue);
    expect(error.invalidKeys).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
  });

  it("rejects non-http(s) URL protocols", () => {
    expect(() =>
      parseEnv({ NEXT_PUBLIC_APP_URL: "javascript://alert(1)" }),
    ).toThrow(EnvValidationError);
  });
});

describe("runtime accessors", () => {
  beforeEach(() => {
    for (const key of ENV_KEYS) vi.stubEnv(key, "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reports services as unconfigured when keys are absent", async () => {
    const { isConfigured, getMissingEnvKeys } = await loadEnvModule();
    expect(isConfigured.supabase()).toBe(false);
    expect(isConfigured.gemini()).toBe(false);
    expect(getMissingEnvKeys("supabase")).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    ]);
  });

  it("requireEnv throws MissingEnvError for absent keys", async () => {
    const { requireEnv, MissingEnvError } = await loadEnvModule();
    expect(() => requireEnv("GEMINI_API_KEY")).toThrow(MissingEnvError);
  });

  it("requireEnv returns configured values", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    const { requireEnv, isConfigured } = await loadEnvModule();
    expect(requireEnv("GEMINI_API_KEY")).toBe("test-key");
    expect(isConfigured.gemini()).toBe(true);
    expect(isConfigured.supabase()).toBe(true);
    expect(isConfigured.supabaseAdmin()).toBe(false);
  });
});
