import { z } from "zod";

import type { Locale } from "@/config/i18n";

export const ALLOWED_CODE_DURATIONS = [7, 30, 90, 365] as const;
export type AllowedCodeDurationDays = (typeof ALLOWED_CODE_DURATIONS)[number];

export type RedeemErrorCode =
  | "INVALID_CODE"
  | "EXPIRED_CODE"
  | "ALREADY_REDEEMED"
  | "CODE_EXHAUSTED";

const NORMALIZED_CODE_PATTERN = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;

/**
 * Normalizes user-entered activation codes:
 *  - Trims surrounding whitespace, converts to uppercase, and normalizes spaces/underscores to `-`.
 *  - Auto-inserts dashes when a 14-char `PHOTONXXXXXXXX` code is pasted without separators.
 */
export function normalizeRedeemCode(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  if (/^PHOTON[A-Z0-9]{8}$/.test(cleaned)) {
    return `PHOTON-${cleaned.slice(6, 10)}-${cleaned.slice(10, 14)}`;
  }

  return cleaned;
}

export function isValidRedeemCodeFormat(normalizedOrRaw: string): boolean {
  const normalized = normalizeRedeemCode(normalizedOrRaw);
  if (normalized.length < 6 || normalized.length > 64) {
    return false;
  }
  return NORMALIZED_CODE_PATTERN.test(normalized);
}

export const redeemCodeRequestSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(6, "Activation code must be at least 6 characters.")
      .max(64, "Activation code must be at most 64 characters."),
    locale: z.enum(["en", "ar"]).optional().default("en"),
  })
  .strict();

export const adminGenerateCodesSchema = z
  .object({
    count: z.number().int().min(1).max(100).optional().default(1),
    durationDays: z.union([
      z.literal(7),
      z.literal(30),
      z.literal(365),
      z.literal(90),
    ]),
    maxUses: z.number().int().min(1).max(10_000).optional().default(1),
    expiresAt: z
      .string()
      .datetime({ offset: true })
      .nullable()
      .optional(),
    note: z.string().trim().max(280).optional(),
  })
  .strict();

export const adminPatchCodeSchema = z
  .object({
    id: z.uuid(),
    isActive: z.boolean(),
  })
  .strict();

const REDEEM_ERROR_MESSAGES: Record<Locale, Record<RedeemErrorCode, string>> = {
  en: {
    INVALID_CODE:
      "Invalid or inactive activation code. Check the code format (e.g. PHOTON-XXXX-XXXX) and try again.",
    EXPIRED_CODE: "This activation code has expired.",
    ALREADY_REDEEMED:
      "You have already redeemed this activation code on your account.",
    CODE_EXHAUSTED:
      "This activation code has reached its maximum number of redemptions.",
  },
  ar: {
    INVALID_CODE:
      "كود التفعيل غير صالح أو غير نشط. تحقّق من صيغة الكود (مثل PHOTON-XXXX-XXXX) وحاول مرة أخرى.",
    EXPIRED_CODE: "انتهت صلاحية كود التفعيل هذا.",
    ALREADY_REDEEMED: "لقد قمت بتفعيل هذا الكود مسبقاً على حسابك.",
    CODE_EXHAUSTED: "وصل كود التفعيل هذا إلى الحد الأقصى لعدد مرات الاستخدام.",
  },
};

export function getRedeemErrorMessage(
  code: RedeemErrorCode,
  locale: Locale = "en",
): string {
  const lang: Locale = locale === "ar" ? "ar" : "en";
  return REDEEM_ERROR_MESSAGES[lang][code];
}

export function getRedeemSuccessMessage(
  durationDays: number,
  locale: Locale = "en",
): string {
  if (locale === "ar") {
    return `تم تفعيل باقة ChatPhoton Pro بنجاح لمدة ${durationDays} يوماً!`;
  }
  return `ChatPhoton Pro activated for ${durationDays} days!`;
}
