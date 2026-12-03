import { z } from "zod";

export const ALLOWED_SIGNUP_EMAIL_DOMAIN = "gmail.com" as const;

export const GMAIL_ONLY_SIGNUP_MESSAGE =
  "Only @gmail.com email addresses are allowed for email registration. You can also continue with Google.";

export const DUPLICATE_GMAIL_ACCOUNT_MESSAGE =
  "An account with this Gmail address already exists (dots and +aliases share the same Gmail inbox). Please sign in with Google or your existing email instead.";

const baseEmailValidator = z.email({ error: "Enter a valid email address." });

/**
 * Derives the canonical identity for an email address so Gmail `.` and `+alias`
 * variants (`j.doe+promo@gmail.com`, `jdoe@googlemail.com`, `JDOE@GMAIL.COM`)
 * all resolve deterministically to `jdoe@gmail.com`.
 *
 * Mirrors `public.canonicalize_email(text)` in PostgreSQL 1-for-1.
 * Returns `null` when the input is empty, malformed, or yields an empty Gmail local-part.
 */
export function canonicalizeEmail(
  rawEmail: string | null | undefined,
): string | null {
  if (typeof rawEmail !== "string") return null;
  const cleaned = rawEmail.trim().toLowerCase();
  if (!cleaned || cleaned.length > 254 || /\s/.test(cleaned)) {
    return null;
  }

  const parts = cleaned.split("@");
  if (parts.length !== 2) return null;

  const [localPart, domainPart] = parts;
  if (!localPart || !domainPart || !domainPart.includes(".")) {
    return null;
  }

  if (domainPart === "gmail.com" || domainPart === "googlemail.com") {
    if (localPart.startsWith("+")) {
      return null;
    }
    const withoutAlias = localPart.split("+")[0] ?? "";
    const canonicalLocal = withoutAlias.replace(/\./g, "");
    if (!canonicalLocal) {
      return null;
    }
    return `${canonicalLocal}@gmail.com`;
  }

  return `${localPart}@${domainPart}`;
}

/**
 * Enforces that email/password registration strictly accepts valid `@gmail.com`
 * addresses with a non-empty canonical Gmail local-part (rejecting temp-mail,
 * custom domains, subdomains, `@googlemail.com`, and degenerate `+tag@gmail.com`).
 */
export function isStrictGmailRegistrationEmail(rawEmail: string): boolean {
  const cleaned = rawEmail.trim().toLowerCase();
  if (!cleaned || cleaned.length > 254) return false;
  if (!baseEmailValidator.safeParse(cleaned).success) return false;

  const parts = cleaned.split("@");
  if (parts.length !== 2) return false;

  const [localPart, domainPart] = parts;
  if (!localPart || domainPart !== ALLOWED_SIGNUP_EMAIL_DOMAIN) {
    return false;
  }
  if (localPart.startsWith("+")) {
    return false;
  }

  const canonical = canonicalizeEmail(cleaned);
  return canonical !== null && canonical.endsWith(`@${ALLOWED_SIGNUP_EMAIL_DOMAIN}`);
}

/**
 * Pure application-layer check comparing a candidate email against existing
 * account emails using canonical Gmail normalization (`.` and `+alias` invariant).
 */
export function hasCanonicalEmailConflict(
  candidateEmail: string,
  existingEmails: Iterable<string | null | undefined>,
): boolean {
  const candidateCanonical = canonicalizeEmail(candidateEmail);
  if (!candidateCanonical) return false;

  for (const existing of existingEmails) {
    if (!existing) continue;
    if (canonicalizeEmail(existing) === candidateCanonical) {
      return true;
    }
  }

  return false;
}

/**
 * Translates raw Supabase Auth / PostgreSQL anti-farming trigger errors into
 * clear, safe user-facing messages without leaking internal schema details.
 */
export function mapSignUpAuthError(
  rawMessage: string | null | undefined,
): string {
  const message = rawMessage?.trim() ?? "";
  if (!message) {
    return "Unable to complete registration.";
  }

  if (/email_domain_not_allowed/i.test(message)) {
    return GMAIL_ONLY_SIGNUP_MESSAGE;
  }

  if (
    /canonical_email_exists|idx_profiles_canonical_email_unique|user already registered|already been registered|database error saving new user/i.test(
      message,
    )
  ) {
    return DUPLICATE_GMAIL_ACCOUNT_MESSAGE;
  }

  return message;
}

const emailField = z
  .string({ error: "Enter a valid email address." })
  .trim()
  .max(254, { error: "Enter a valid email address." })
  .pipe(baseEmailValidator)
  .transform((v) => v.toLowerCase());

const gmailSignUpEmailField = emailField.refine(
  (email) => isStrictGmailRegistrationEmail(email),
  { message: GMAIL_ONLY_SIGNUP_MESSAGE },
);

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
    email: gmailSignUpEmailField,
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
