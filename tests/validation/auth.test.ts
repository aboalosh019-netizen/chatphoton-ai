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
  it("normalizes email and validates sign-up payloads", () => {
    const res = signUpSchema.safeParse({
      displayName: "  Ada Lovelace  ",
      email: "ADA@Example.com",
      password: "strong-password-123",
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.displayName).toBe("Ada Lovelace");
      expect(res.data.email).toBe("ada@example.com");
    }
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
