import { z } from "zod";

const emailField = z
  .email({ error: "Enter a valid email address." })
  .trim()
  .max(254)
  .transform((v) => v.toLowerCase());

const GMAIL_LOCAL_REGEX = /^[a-z0-9]+(\.[a-z0-9]+)*$/;

export function isAllowedGmailAddress(email: string): boolean {
  const cleaned = email.trim().toLowerCase();
  const parts = cleaned.split("@");
  if (parts.length !== 2) return false;
  const [localPart, domainPart] = parts;
  if (domainPart !== "gmail.com") return false;
  if (!localPart || localPart.includes("+") || !GMAIL_LOCAL_REGEX.test(localPart)) {
    return false;
  }
  return true;
}

const signUpEmailField = emailField.refine(isAllowedGmailAddress, {
  message:
    "التسجيل متاح ببريد @gmail.com فقط بدون علامة (+) — Registration is limited to @gmail.com only (no '+' aliases).",
});

const passwordField = z
  .string()
  .min(8, { error: "Password must be at least 8 characters." })
  .max(128, { error: "Password must not exceed 128 characters." });

export const loginSchema = z
  .object({
    email: emailField,
    password: z.string().min(1, { error: "Password is required." }).max(128),
    next: z.string().optional(),
  })
  .strict();

export const signUpSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1, { error: "Display name is required." })
      .max(80, { error: "Display name must not exceed 80 characters." }),
    email: signUpEmailField,
    password: passwordField,
    next: z.string().optional(),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: emailField,
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    password: passwordField,
    confirmPassword: z.string().min(1, { error: "Confirm your new password." }),
  })
  .strict()
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

/**
 * Prevents open-redirect attacks by allowing only single-leading-slash
 * internal paths (rejecting `//evil.com`, `/\evil.com`, protocol URLs, etc.).
 */
export function sanitizeRedirectPath(
  rawNext: string | null | undefined,
  fallback = "/",
): string {
  if (!rawNext) return fallback;
  const trimmed = rawNext.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("://")
  ) {
    return fallback;
  }
  return trimmed;
}
