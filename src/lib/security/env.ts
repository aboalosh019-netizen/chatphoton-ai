import "server-only";

import { z } from "zod";

/**
 * Server-side environment validation for ChatPhoton AI.
 *
 * Design goals:
 *  - Importing this module never throws, so `next build` succeeds even when
 *    credentials are not yet configured (all keys are optional at parse time).
 *  - Malformed values (e.g. an invalid URL) fail loudly with an aggregated
 *    error that names the variables but NEVER echoes their values.
 *  - Required-at-use semantics via `requireEnv()`, so route handlers can return
 *    a clean "not configured" response instead of crashing.
 *  - Secrets are only ever read here; this module is guarded by `server-only`.
 */

/** Treat empty / whitespace-only strings as "not set". */
const emptyToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const httpUrl = z.url({
  protocol: /^https?$/,
  error: "must be a valid http(s) URL",
});

const nonEmpty = z.string().trim().min(1, { error: "must not be empty" });

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(emptyToUndefined, schema.optional());

export const DEFAULT_APP_URL = "http://localhost:3000";

/** Values that are safe to expose to the browser (anon key is protected by RLS). */
const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: optional(httpUrl),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optional(nonEmpty),
  NEXT_PUBLIC_APP_URL: z.preprocess(
    emptyToUndefined,
    httpUrl.default(DEFAULT_APP_URL),
  ),
});

/** Server-only secrets and cloud model routing config. Never prefix with NEXT_PUBLIC_. */
const serverSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: optional(nonEmpty),
  GEMINI_API_KEY: optional(nonEmpty),
  OPENAI_COMPAT_BASE_URL: optional(httpUrl),
  OPENAI_COMPAT_API_KEY: optional(nonEmpty),
  CLOUD_MODEL_QWEN_3B: optional(nonEmpty),
  CLOUD_MODEL_QWEN_3B_UNCENSORED: optional(nonEmpty),
  CLOUD_MODEL_DOLPHIN_12B: optional(nonEmpty),
  ADMIN_EMAILS: optional(nonEmpty),
});

const envSchema = publicSchema.extend(serverSchema.shape);

export type ServerEnv = z.infer<typeof envSchema>;
export type EnvKey = keyof ServerEnv;
export type RawEnv = Partial<Record<EnvKey, string | undefined>>;

export class EnvValidationError extends Error {
  readonly invalidKeys: readonly string[];

  constructor(issues: readonly z.core.$ZodIssue[]) {
    const lines = issues.map((issue) => {
      const key = issue.path.map(String).join(".") || "(root)";
      return `  - ${key}: ${issue.message}`;
    });
    super(`Invalid environment variables:\n${lines.join("\n")}`);
    this.name = "EnvValidationError";
    this.invalidKeys = [
      ...new Set(issues.map((issue) => issue.path.map(String).join("."))),
    ];
  }
}

export class MissingEnvError extends Error {
  readonly key: EnvKey;

  constructor(key: EnvKey) {
    super(
      `Missing required environment variable "${key}". ` +
        "Add it to .env.local (see .env.example) and restart the server.",
    );
    this.name = "MissingEnvError";
    this.key = key;
  }
}

/**
 * Reads the raw values. `NEXT_PUBLIC_*` variables are referenced statically so
 * Next.js can inline them where needed; secrets are read only on the server.
 */
function readRawEnv(): RawEnv {
  return {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_COMPAT_BASE_URL: process.env.OPENAI_COMPAT_BASE_URL,
    OPENAI_COMPAT_API_KEY: process.env.OPENAI_COMPAT_API_KEY,
    CLOUD_MODEL_QWEN_3B: process.env.CLOUD_MODEL_QWEN_3B,
    CLOUD_MODEL_QWEN_3B_UNCENSORED: process.env.CLOUD_MODEL_QWEN_3B_UNCENSORED,
    CLOUD_MODEL_DOLPHIN_12B: process.env.CLOUD_MODEL_DOLPHIN_12B,
    ADMIN_EMAILS: process.env.ADMIN_EMAILS,
  };
}

/** Pure parser (exported for testing). Throws `EnvValidationError` on malformed values. */
export function parseEnv(raw: RawEnv): ServerEnv {
  const result = envSchema.safeParse(raw, { reportInput: false });
  if (!result.success) {
    throw new EnvValidationError(result.error.issues);
  }
  return result.data;
}

let cachedEnv: ServerEnv | undefined;

/** Lazily validated, cached, typed environment. */
export function getServerEnv(): ServerEnv {
  cachedEnv ??= parseEnv(readRawEnv());
  return cachedEnv;
}

/** Returns the value of `key`, or throws `MissingEnvError` if it is not set. */
export function requireEnv<K extends EnvKey>(key: K): NonNullable<ServerEnv[K]> {
  const value = getServerEnv()[key];
  if (value === undefined || value === null) {
    throw new MissingEnvError(key);
  }
  return value as NonNullable<ServerEnv[K]>;
}

/**
 * Parses a comma-separated `ADMIN_EMAILS` string into a normalized lowercase set.
 * Fails closed (empty set) when unset.
 */
export function parseAdminEmails(rawAdminEmails?: string): ReadonlySet<string> {
  const raw = rawAdminEmails ?? getServerEnv().ADMIN_EMAILS;
  if (!raw) return new Set();
  const normalized = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0 && entry.includes("@"));
  return new Set(normalized);
}

export function isAdminEmail(
  email: string | null | undefined,
  rawAdminEmails?: string,
): boolean {
  if (!email) return false;
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return false;
  const allowlist = parseAdminEmails(rawAdminEmails);
  return allowlist.has(normalizedEmail);
}

const SERVICE_KEYS = {
  supabase: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"],
  supabaseAdmin: [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ],
  gemini: ["GEMINI_API_KEY"],
  openaiCompat: ["OPENAI_COMPAT_BASE_URL"],
} as const satisfies Record<string, readonly EnvKey[]>;

export type ConfigurableService = keyof typeof SERVICE_KEYS;

/** Lists the env vars a service still needs (for setup guidance, never values). */
export function getMissingEnvKeys(service: ConfigurableService): EnvKey[] {
  const env = getServerEnv();
  return SERVICE_KEYS[service].filter((key) => env[key] === undefined);
}

export const isConfigured = {
  supabase: (): boolean => getMissingEnvKeys("supabase").length === 0,
  supabaseAdmin: (): boolean => getMissingEnvKeys("supabaseAdmin").length === 0,
  gemini: (): boolean => getMissingEnvKeys("gemini").length === 0,
  openaiCompat: (): boolean => getMissingEnvKeys("openaiCompat").length === 0,
} as const satisfies Record<ConfigurableService, () => boolean>;
