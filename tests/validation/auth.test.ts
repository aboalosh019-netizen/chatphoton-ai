import { describe, expect, it } from "vitest";

import {
  forgotPasswordSchema,
  loginSchema,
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

describe("auth validation & redirect sanitization", () => {
  it("normalizes Gmail addresses and restricts sign-up to @gmail.com without plus aliases", () => {
    const validGmail = signUpSchema.safeParse({
      displayName: "  Ada Lovelace  ",
      email: "  ADA.Lovelace@Gmail.com  ",
      password: "strong-password-123",
    });
    expect(validGmail.success).toBe(true);
    if (validGmail.success) {
      expect(validGmail.data.displayName).toBe("Ada Lovelace");
      expect(validGmail.data.email).toBe("adalovelace@gmail.com");
    }

    const nonGmail = signUpSchema.safeParse({
      displayName: "Ada Lovelace",
      email: "ADA@Example.com",
      password: "strong-password-123",
    });
    expect(nonGmail.success).toBe(false);

    const plusAliasGmail = signUpSchema.safeParse({
      displayName: "Ada Lovelace",
      email: "ada+alias@gmail.com",
      password: "strong-password-123",
    });
    expect(plusAliasGmail.success).toBe(false);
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

  it("rejects extra fields on strict auth schemas", () => {
    expect(
      loginSchema.safeParse({
        email: "user@example.com",
        password: "password123",
        user_id: "spoofed-id",
      }).success,
    ).toBe(false);

    expect(
      forgotPasswordSchema.safeParse({
        email: "user@example.com",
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
