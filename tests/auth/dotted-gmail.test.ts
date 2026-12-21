import { createHash, randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      if (value) jar.set(name, value);
      else jar.delete(name);
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

const DOTTED = "first.last@gmail.com";
const DOTLESS = "firstlast@gmail.com";
const APP = "https://app.example.com";

/** Fake Supabase Auth server; the real supabase-js client talks to it. */
interface Account {
  readonly password: string;
  readonly unconfirmed?: boolean;
}
let accounts: Record<string, Account>;
let attempts: string[];
let emails: { readonly to: string; readonly link: URL }[];
let flows: Map<string, { readonly email: string; readonly challenge: string }>;
let recoverError: Record<string, string>;

let errorFormat: "current" | "older";

const json = (body: unknown) => Response.json(body);
/** Supabase Auth reports error codes in one of two formats, depending on its version. */
const failure = (code: string, message: string, status = 400) =>
  errorFormat === "current"
    ? Response.json({ code, message }, { status, headers: { "X-Supabase-Api-Version": "2024-01-01" } })
    : Response.json({ code: status, error_code: code, msg: message }, { status });
const session = (email: string) => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return {
    access_token: `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "u", exp: 4e9 })}.c2ln`,
    refresh_token: "r",
    token_type: "bearer",
    expires_in: 3600,
    user: { id: "u", email, aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "" },
  };
};

async function authServer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const body = JSON.parse(String(init?.body ?? "{}"));
  if (url.pathname.endsWith("/recover")) {
    if (recoverError[body.email]) {
      return failure("over_email_send_rate_limit", recoverError[body.email]!, 429);
    }
    // Like Supabase: success either way, but only a real account gets an email.
    if (accounts[body.email]) {
      const code = randomUUID();
      flows.set(code, { email: body.email, challenge: body.code_challenge });
      const link = new URL(url.searchParams.get("redirect_to")!);
      link.searchParams.set("code", code);
      emails.push({ to: body.email, link });
    }
    return json({});
  }
  if (url.searchParams.get("grant_type") === "pkce") {
    const flow = flows.get(body.auth_code);
    flows.delete(body.auth_code);
    const challenge = createHash("sha256").update(String(body.code_verifier)).digest("base64url");
    return flow?.challenge === challenge
      ? json(session(flow.email))
      : failure("bad_code_verifier", "bad verifier");
  }
  attempts.push(body.email);
  const account = accounts[body.email];
  if (account?.password !== body.password) {
    return failure("invalid_credentials", "Invalid login credentials");
  }
  return account?.unconfirmed
    ? failure("email_not_confirmed", "Email not confirmed")
    : json(session(body.email));
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", APP);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubGlobal("fetch", vi.fn(authServer));
  jar.clear();
  accounts = {};
  attempts = [];
  emails = [];
  flows = new Map();
  recoverError = {};
  errorFormat = "current";
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
async function login(email: string, password = "right-password") {
  const { loginAction } = await import("@/app/(auth)/actions");
  try {
    return await loginAction({ status: "idle" }, form({ email, password }));
  } catch (error) {
    return (error as Error).message;
  }
}
async function forgot(email: string) {
  const { forgotPasswordAction } = await import("@/app/(auth)/actions");
  return forgotPasswordAction({ status: "idle" }, form({ email }));
}
/** Opens an emailed link in the same browser and returns where it lands. */
async function open(link: URL) {
  const { GET } = await import("@/app/auth/callback/route");
  const response = await GET(new NextRequest(link));
  return response.headers.get("location");
}

describe("login", () => {
  it("signs in an older account stored with dots, without a second attempt", async () => {
    accounts[DOTTED] = { password: "right-password" };
    expect(await login(" First.Last@Gmail.com ")).toBe("REDIRECT:/");
    expect(attempts).toEqual([DOTTED]);
  });

  it.each(["current", "older"] as const)("falls back to the address without dots (%s errors)", async (format) => {
    errorFormat = format;
    accounts[DOTLESS] = { password: "right-password" };
    expect(await login(DOTTED)).toBe("REDIRECT:/");
    expect(attempts).toEqual([DOTTED, DOTLESS]);
  });

  it("prefers the address as typed when both accounts exist", async () => {
    accounts[DOTTED] = { password: "right-password" };
    accounts[DOTLESS] = { password: "right-password" };
    await login(DOTTED);
    expect(attempts).toEqual([DOTTED]);
  });

  it("gives the same answer for a wrong password and an unknown account", async () => {
    const unknown = await login(DOTTED);
    accounts[DOTTED] = { password: "right-password" };
    expect(await login(DOTTED, "wrong")).toEqual(unknown);
    expect(unknown).toEqual({ status: "error", message: "Invalid login credentials" });
    expect(attempts).toHaveLength(4);
  });

  it("does not retry when the typed account exists but is unconfirmed", async () => {
    accounts[DOTTED] = { password: "right-password", unconfirmed: true };
    expect(await login(DOTTED)).toEqual({ status: "error", message: "Email not confirmed" });
    expect(attempts).toEqual([DOTTED]);
  });

  it.each([DOTLESS, "first.last@example.com", "first.last+tag@gmail.com"])(
    "tries only the typed address for %s",
    async (email) => {
      await login(email);
      expect(attempts).toEqual([email]);
    },
  );
});

describe("password reset", () => {
  it.each([
    ["stored with dots", DOTTED],
    ["stored without dots", DOTLESS],
  ])("emails a working link to an account %s", async (_label, stored) => {
    accounts[stored] = { password: "x" };
    expect(await forgot(DOTTED)).toEqual({ status: "reset_sent" });
    expect(emails.map((email) => email.to)).toEqual([stored]);
    expect(await open(emails[0]!.link)).toBe(`${APP}/reset-password`);
  });

  it.each([[0, 1], [1, 0]])("keeps both links working when both accounts exist (%i then %i)", async (...order) => {
    accounts[DOTTED] = { password: "x" };
    accounts[DOTLESS] = { password: "x" };
    await forgot(DOTTED);
    expect(emails).toHaveLength(2);
    for (const index of order) {
      expect(await open(emails[index]!.link)).toBe(`${APP}/reset-password`);
    }
  });

  it("does not reveal whether an account exists", async () => {
    expect(await forgot(DOTTED)).toEqual({ status: "reset_sent" });
    expect(emails).toHaveLength(0);
  });

  it.each([DOTTED, DOTLESS])("reports a Supabase error for %s", async (email) => {
    recoverError[email] = "Too many emails";
    expect(await forgot(DOTTED)).toEqual({ status: "error", message: "Too many emails" });
  });

  it("leaves other addresses and their link unchanged", async () => {
    accounts["first.last@example.com"] = { password: "x" };
    await forgot("first.last@example.com");
    expect(emails[0]!.link.searchParams.has("sb_flow_id")).toBe(false);
    expect(await open(emails[0]!.link)).toBe(`${APP}/reset-password`);
  });

  it("rejects a link opened without its browser, or with a forged flow id", async () => {
    accounts[DOTLESS] = { password: "x" };
    await forgot(DOTTED);
    const forged = new URL(emails[0]!.link);
    forged.searchParams.set("sb_flow_id", "0".repeat(32));
    expect(await open(forged)).toBe(`${APP}/login?error=auth_callback_failed`);
    jar.clear();
    expect(await open(emails[0]!.link)).toBe(`${APP}/login?error=auth_callback_failed`);
  });
});
