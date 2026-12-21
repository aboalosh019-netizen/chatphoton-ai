import { z } from "zod";

const GMAIL_LOCAL_REGEX = /^[a-z0-9]+(\.[a-z0-9]+)*$/;

/**
 * Validates and canonicalizes a `@gmail.com` address by stripping dot-variants
 * from the local part (`a.b@gmail.com` -> `ab@gmail.com`) while rejecting `+`
 * subaddressing aliases and non-Gmail domains (matching `normalizeGmail` in `trialGuard.ts`).
 */
export function canonicalizeGmailAddress(rawEmail: string): string | null {
  const cleaned = rawEmail.trim().toLowerCase();
  const parts = cleaned.split("@");
  if (parts.length !== 2) return null;
  const [localPart, domainPart] = parts;
  if (domainPart !== "gmail.com") return null;
  if (!localPart || localPart.includes("+") || !GMAIL_LOCAL_REGEX.test(localPart)) {
    return null;
  }
  const canonicalLocal = localPart.replace(/\./g, "");
  if (!canonicalLocal) return null;
  return `${canonicalLocal}@gmail.com`;
}

export function isAllowedGmailAddress(email: string): boolean {
  return canonicalizeGmailAddress(email) !== null;
}

/**
 * Addresses an existing account may be stored under, in lookup order: exactly as
 * typed, then without Gmail dots. Sign-up stores `ab@gmail.com`, but accounts
 * created before that rule keep their dots (`a.b@gmail.com`).
 */
export function accountEmailCandidates(typedEmail: string): readonly string[] {
  const typed = typedEmail.trim().toLowerCase();
  const withoutDots = canonicalizeGmailAddress(typed);
  return withoutDots && withoutDots !== typed ? [typed, withoutDots] : [typed];
}

const trimmedEmailBase = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email({ error: "Enter a valid email address." }));

const emailField = trimmedEmailBase.transform((email) => email.toLowerCase());

const signUpEmailField = trimmedEmailBase
  .refine(isAllowedGmailAddress, {
    message:
      "التسجيل متاح ببريد @gmail.com فقط بدون علامة (+) — Registration is limited to @gmail.com only (no '+' aliases).",
  })
  .transform((email) => canonicalizeGmailAddress(email)!);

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

const REDIRECT_VALIDATION_ORIGIN = "https://chatphoton.local";
const REDIRECT_FORBIDDEN_CHAR_REGEX = /[\u0000-\u001F\u007F\uFFFD]/;

function parseValidatedRelativeRedirect(rawCandidate: string): string | null {
  if (!rawCandidate || REDIRECT_FORBIDDEN_CHAR_REGEX.test(rawCandidate)) {
    return null;
  }
  if (rawCandidate.includes("\\")) {
    return null;
  }

  const trimmed = rawCandidate.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\")
  ) {
    return null;
  }

  // Reject malformed percent-encoding and dangerous encoded control/backslash sequences
  // without mutating or repeatedly decoding valid input.
  let decodedTrimmed: string;
  try {
    decodedTrimmed = decodeURIComponent(trimmed);
  } catch {
    return null;
  }

  if (
    REDIRECT_FORBIDDEN_CHAR_REGEX.test(decodedTrimmed) ||
    decodedTrimmed.includes("\\")
  ) {
    return null;
  }

  let candidate: URL;
  try {
    candidate = new URL(trimmed, REDIRECT_VALIDATION_ORIGIN);
  } catch {
    return null;
  }

  if (
    candidate.origin !== REDIRECT_VALIDATION_ORIGIN ||
    candidate.username !== "" ||
    candidate.password !== ""
  ) {
    return null;
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(candidate.pathname);
  } catch {
    return null;
  }

  if (
    !candidate.pathname.startsWith("/") ||
    candidate.pathname.startsWith("//") ||
    candidate.pathname.includes("\\") ||
    !decodedPathname.startsWith("/") ||
    decodedPathname.startsWith("//") ||
    decodedPathname.includes("\\") ||
    REDIRECT_FORBIDDEN_CHAR_REGEX.test(candidate.pathname) ||
    REDIRECT_FORBIDDEN_CHAR_REGEX.test(decodedPathname) ||
    REDIRECT_FORBIDDEN_CHAR_REGEX.test(candidate.search) ||
    REDIRECT_FORBIDDEN_CHAR_REGEX.test(candidate.hash)
  ) {
    return null;
  }

  return `${candidate.pathname}${candidate.search}${candidate.hash}`;
}

/**
 * Prevents open-redirect attacks by rejecting ASCII control characters,
 * backslashes, malformed encodings, protocol-relative paths, and external
 * origins, resolving candidates strictly against a fixed trusted base origin.
 */
export function sanitizeRedirectPath(
  rawNext: string | null | undefined,
  fallback = "/",
): string {
  const safeFallback = parseValidatedRelativeRedirect(fallback) ?? "/";
  if (typeof rawNext !== "string") {
    return safeFallback;
  }
  return parseValidatedRelativeRedirect(rawNext) ?? safeFallback;
}
