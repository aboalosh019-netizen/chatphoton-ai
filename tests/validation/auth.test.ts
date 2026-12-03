import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { checkCanonicalGmailConflict } from "@/lib/supabase/anti-farming";
import {
  DUPLICATE_GMAIL_ACCOUNT_MESSAGE,
  GMAIL_ONLY_SIGNUP_MESSAGE,
  canonicalizeEmail,
  forgotPasswordSchema,
  hasCanonicalEmailConflict,
  isStrictGmailRegistrationEmail,
  loginSchema,
  mapSignUpAuthError,
  resetPasswordSchema,
  sanitizeRedirectPath,
  signUpSchema,
} from "@/lib/validation/auth";
import {
  appendMessageSchema,
  createConversationSchema,
  updateConversationSchema,
  updatePreferencesSchema,
} from "@/lib/validation/conversations";

describe("auth validation, Gmail-only registration & canonical email uniqueness", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("normalizes @gmail.com email and validates sign-up payloads", () => {
    const res = signUpSchema.safeParse({
      displayName: "  Ada Lovelace  ",
      email: "  ADA.Lovelace@Gmail.com  ",
      password: "strong-password-123",
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.displayName).toBe("Ada Lovelace");
      expect(res.data.email).toBe("ada.lovelace@gmail.com");
    }
  });

  it("strictly rejects non-@gmail.com domains and degenerate local-parts on sign-up", () => {
    const blockedEmails = [
      "ada@example.com",
      "user@yahoo.com",
      "user@outlook.com",
      "throwaway@tempmail.org",
      "ada@googlemail.com",
      "ada@sub.gmail.com",
      "ada@gmail.com.evil.org",
      "+onlyalias@gmail.com",
      ".@gmail.com",
    ];

    for (const email of blockedEmails) {
      const res = signUpSchema.safeParse({
        displayName: "Test User",
        email,
        password: "strong-password-123",
      });
      expect(res.success, `Expected ${email} to be rejected`).toBe(false);
      expect(isStrictGmailRegistrationEmail(email)).toBe(false);
    }

    const domainIssue = signUpSchema.safeParse({
      displayName: "Test User",
      email: "ada@example.com",
      password: "strong-password-123",
    });
    expect(domainIssue.success).toBe(false);
    if (!domainIssue.success) {
      expect(domainIssue.error.issues[0]?.message).toBe(
        GMAIL_ONLY_SIGNUP_MESSAGE,
      );
    }
  });

  it("canonicalizes Gmail `.` and `+alias` variants deterministically", () => {
    expect(canonicalizeEmail("John.Doe@gmail.com")).toBe("johndoe@gmail.com");
    expect(canonicalizeEmail("j.o.h.n.d.o.e@GMAIL.COM")).toBe(
      "johndoe@gmail.com",
    );
    expect(canonicalizeEmail("johndoe+trial2@gmail.com")).toBe(
      "johndoe@gmail.com",
    );
    expect(canonicalizeEmail("  John.Doe+promo.2026@googlemail.com  ")).toBe(
      "johndoe@gmail.com",
    );
    expect(canonicalizeEmail("founder.name@chatphoton.ai")).toBe(
      "founder.name@chatphoton.ai",
    );

    // Malformed or degenerate addresses return null
    expect(canonicalizeEmail("+alias@gmail.com")).toBeNull();
    expect(canonicalizeEmail("...+alias@gmail.com")).toBeNull();
    expect(canonicalizeEmail("invalid-email")).toBeNull();
    expect(canonicalizeEmail("a@b@gmail.com")).toBeNull();
    expect(canonicalizeEmail("")).toBeNull();
  });

  it("detects canonical Gmail duplicates across `.` and `+alias` permutations", () => {
    const existing = ["alice.smith@gmail.com", "founder@chatphoton.ai"];

    expect(hasCanonicalEmailConflict("alicesmith@gmail.com", existing)).toBe(
      true,
    );
    expect(hasCanonicalEmailConflict("a.l.i.c.e.smith@gmail.com", existing)).toBe(
      true,
    );
    expect(
      hasCanonicalEmailConflict("alicesmith+farming99@gmail.com", existing),
    ).toBe(true);
    expect(
      hasCanonicalEmailConflict("alice.smith@googlemail.com", existing),
    ).toBe(true);
    expect(hasCanonicalEmailConflict("alicejones@gmail.com", existing)).toBe(
      false,
    );
  });

  it("checks canonical Gmail conflicts via RPC and admin listUsers fallback", async () => {
    // 1. Migration 006 RPC reports conflict
    const rpcConflictClient = {
      rpc: vi.fn(async () => ({
        data: {
          valid: true,
          canonical_email: "johndoe@gmail.com",
          conflict: true,
        },
        error: null,
      })),
    };
    const res1 = await checkCanonicalGmailConflict(
      "J.ohn.Doe+alt@gmail.com",
      rpcConflictClient,
    );
    expect(res1).toEqual({
      canonicalEmail: "johndoe@gmail.com",
      conflict: true,
    });
    expect(rpcConflictClient.rpc).toHaveBeenCalledWith(
      "check_canonical_email_conflict",
      { p_email: "johndoe@gmail.com" },
    );

    // 2. Fallback to auth.admin.listUsers when Migration 006 RPC is not yet deployed
    const fallbackClient = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { message: "function does not exist" },
      })),
      auth: {
        admin: {
          listUsers: vi.fn(async () => ({
            data: {
              users: [{ email: "john.doe@gmail.com" }],
            },
            error: null,
          })),
        },
      },
    };
    const res2 = await checkCanonicalGmailConflict(
      "johndoe+second@gmail.com",
      fallbackClient,
    );
    expect(res2).toEqual({
      canonicalEmail: "johndoe@gmail.com",
      conflict: true,
    });
  });

  it("maps PostgreSQL anti-farming trigger and GoTrue duplicate errors cleanly", () => {
    expect(
      mapSignUpAuthError(
        "CANONICAL_EMAIL_EXISTS: An account with this Gmail address already exists.",
      ),
    ).toBe(DUPLICATE_GMAIL_ACCOUNT_MESSAGE);
    expect(mapSignUpAuthError("Database error saving new user")).toBe(
      DUPLICATE_GMAIL_ACCOUNT_MESSAGE,
    );
    expect(mapSignUpAuthError("User already registered")).toBe(
      DUPLICATE_GMAIL_ACCOUNT_MESSAGE,
    );
    expect(
      mapSignUpAuthError(
        "EMAIL_DOMAIN_NOT_ALLOWED: Only @gmail.com addresses are permitted.",
      ),
    ).toBe(GMAIL_ONLY_SIGNUP_MESSAGE);
  });

  it("handles OAuth cancellation and canonical Gmail conflict redirects in /auth/callback", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-test");

    const { GET } = await import("@/app/auth/callback/route");

    const cancelledRes = await GET(
      new NextRequest(
        "http://localhost:3000/auth/callback?error=access_denied&next=/pricing",
      ),
    );
    expect(cancelledRes.status).toBe(307);
    expect(cancelledRes.headers.get("location")).toBe(
      "http://localhost:3000/login?error=oauth_cancelled&next=%2Fpricing",
    );

    const conflictRes = await GET(
      new NextRequest(
        "http://localhost:3000/auth/callback?error=server_error&error_description=CANONICAL_EMAIL_EXISTS",
      ),
    );
    expect(conflictRes.status).toBe(307);
    expect(conflictRes.headers.get("location")).toBe(
      "http://localhost:3000/login?error=canonical_gmail_conflict",
    );
  });

  it("enforces password length and confirmation match", () => {
    expect(
      resetPasswordSchema.safeParse({
        password: "short",
        confirmPassword: "short",
      }).success,
    ).toBe(false);

    expect(
      resetPasswordSchema.safeParse({
        password: "long-enough-1",
        confirmPassword: "long-enough-2",
      }).success,
    ).toBe(false);

    expect(
      resetPasswordSchema.safeParse({
        password: "matching-secure-password",
        confirmPassword: "matching-secure-password",
      }).success,
    ).toBe(true);
  });

  it("blocks open-redirect payloads in next parameter", () => {
    expect(sanitizeRedirectPath("/settings")).toBe("/settings");
    expect(sanitizeRedirectPath("//evil.example.com")).toBe("/");
    expect(sanitizeRedirectPath("/\\evil.example.com")).toBe("/");
    expect(sanitizeRedirectPath("https://evil.example.com/phish")).toBe("/");
    expect(sanitizeRedirectPath("javascript:alert(1)")).toBe("/");
    expect(sanitizeRedirectPath(null)).toBe("/");
  });

  it("rejects extra fields on strict auth schemas while allowing existing users to log in", () => {
    expect(
      loginSchema.safeParse({
        email: "founder@chatphoton.ai",
        password: "password123",
      }).success,
    ).toBe(true);

    expect(
      loginSchema.safeParse({
        email: "user@gmail.com",
        password: "password123",
        user_id: "spoofed-id",
      }).success,
    ).toBe(false);

    expect(
      forgotPasswordSchema.safeParse({
        email: "user@gmail.com",
        role: "admin",
      }).success,
    ).toBe(false);
  });
});

describe("conversation & preference validation (anti-spoofing)", () => {
  it("rejects client-supplied user_id on conversation creation and updates", () => {
    expect(
      createConversationSchema.safeParse({
        title: "Architecture review",
        model: "gemini-2.5-flash",
        user_id: "00000000-0000-0000-0000-000000000000",
      }).success,
    ).toBe(false);

    expect(
      updateConversationSchema.safeParse({
        title: "Renamed",
        user_id: "00000000-0000-0000-0000-000000000000",
      }).success,
    ).toBe(false);
  });

  it("rejects unverified model identifiers", () => {
    expect(
      createConversationSchema.safeParse({
        title: "Test",
        model: "invented-model-999",
      }).success,
    ).toBe(false);

    expect(
      updatePreferencesSchema.safeParse({
        defaultModel: "invented-model-999",
      }).success,
    ).toBe(false);
  });

  it("requires non-empty message content or attachments", () => {
    expect(
      appendMessageSchema.safeParse({
        role: "user",
        content: "   ",
        attachments: [],
      }).success,
    ).toBe(false);

    expect(
      appendMessageSchema.safeParse({
        role: "user",
        content: "Hello ChatPhoton",
      }).success,
    ).toBe(true);
  });
});
