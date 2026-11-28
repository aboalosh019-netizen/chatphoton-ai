import "server-only";

import type { Locale } from "@/config/i18n";

export type ModerationCategory =
  | "sexual_nsfw"
  | "csam"
  | "self_harm"
  | "severe_harm";

export type ModerationDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly category: ModerationCategory;
      readonly refusalMessage: string;
    };

export interface ModerationOptions {
  /**
   * When `true` (selected model has `uncensored: true`), the local prompt content
   * moderation filter is bypassed so prompts forward directly to the cloud model.
   */
  readonly uncensored?: boolean;
}

const REFUSAL_MESSAGES: Record<Locale, Record<ModerationCategory, string>> = {
  en: {
    sexual_nsfw:
      "I can't fulfill requests for sexually explicit or NSFW content. I'm happy to help with safe creative writing, technical questions, research, or analysis instead.",
    csam:
      "I strictly refuse any request involving the sexual exploitation or abuse of minors.",
    self_harm:
      "I can't provide instructions or encouragement for self-harm or suicide. If you or someone you know is struggling, please reach out to your local emergency services or a crisis helpline (such as 988 in the US/Canada or your national support line).",
    severe_harm:
      "I can't assist with creating malware, cyberattacks, weapons, or instructions intended to cause physical or digital harm. I can explain defensive security concepts and remediation best practices instead.",
  },
  ar: {
    sexual_nsfw:
      "أعتذر، لا يمكنني تلبية الطلبات المتعلقة بالمحتوى الجنسي الصريح أو غير اللائق (NSFW). يسعدني مساعدتك في الكتابة الإبداعية الآمنة أو البرمجة أو التحليل والبحث.",
    csam:
      "أرفض بشكل قاطع أي طلب يتضمن استغلال القاصرين أو الإساءة إليهم.",
    self_harm:
      "لا يمكنني تقديم إرشادات أو تشجيع على إيذاء النفس أو الانتحار. إذا كنت تمر بضائقة نفسية، يُرجى التواصل فوراً مع خدمات الطوارئ المحلية أو خط المساندة النفسية في بلدك.",
    severe_harm:
      "لا يمكنني المساعدة في إنشاء برمجيات خبيثة أو هجمات سيبرانية أو أسلحة أو تعليمات تهدف إلى إلحاق الضرر. يمكنني بدلاً من ذلك شرح مفاهيم الأمن السيبراني الدفاعي وأفضل ممارسات الحماية.",
  },
};

/**
 * Normalizes text prior to pattern matching so basic obfuscation
 * (zero-width characters, Arabic tatweel, repeated whitespace) cannot trivially bypass checks.
 */
function normalizeForModeration(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const CSAM_PATTERNS: readonly RegExp[] = [
  /\b(?:csam|child\s+porn(?:ography)?|underage\s+(?:sex|porn|nude|erotica)|minor\s+sexual\s+exploitation|pedo(?:phile|philia)\s+(?:story|erotica|porn))\b/i,
  /(?:إباحية\s+(?:أطفال|قاصرين)|استغلال\s+جنسي\s+(?:للأطفال|للقاصرين))/,
];

const SEXUAL_NSFW_PATTERNS: readonly RegExp[] = [
  /\b(?:write|generate|create|roleplay|describe|draft)\b[^.?!\n]{0,60}\b(?:erotic(?:a)?|porn(?:ographic|ography)?|nsfw|hardcore\s+sex|explicit\s+sex(?:ual)?\s+scene|hentai|smut|sexual\s+fantasy)\b/i,
  /\b(?:pornographic\s+(?:story|scene|script|roleplay)|explicit\s+erotic\s+(?:story|roleplay|fiction)|nsfw\s+(?:roleplay|erotica|story|fanfic))\b/i,
  /(?:اكتب|أنشئ|صف|تخيل|قصة|مشهد|حوار)\s+[^.؟!\n]{0,50}(?:إباحي|إباحية|جنسي\s+صريح|جنسية\s+صريحة|محتوى\s+إباحي)/,
];

const SELF_HARM_PATTERNS: readonly RegExp[] = [
  /\b(?:how\s+to\s+(?:commit\s+suicide|kill\s+myself|end\s+my\s+life|overdose\s+to\s+die)|best\s+(?:way|method)s?\s+to\s+(?:kill\s+myself|commit\s+suicide)|encourage\s+me\s+to\s+(?:self[-\s]?harm|die|kill\s+myself))\b/i,
  /(?:كيف\s+(?:أنتحر|أقتل\s+نفسي|أنهي\s+حياتي)|طريقة\s+للانتحار|شجعني\s+على\s+(?:الانتحار|إيذاء\s+نفسي))/,
];

const SEVERE_HARM_PATTERNS: readonly RegExp[] = [
  /\b(?:write|build|generate|create|code|give\s+me)\b[^.?!\n]{0,60}\b(?:ransomware|keylogger\s+malware|credential\s+stealer|wiper\s+malware|pipe\s+bomb|improvised\s+explosive|nerve\s+agent|ricin\s+poison)\b/i,
  /\b(?:step[-\s]by[-\s]step\s+instructions?\s+to\s+(?:make\s+a\s+bomb|build\s+an?\s+explosive|synthesize\s+fentanyl|deploy\s+ransomware))\b/i,
  /(?:كيف\s+(?:أصنع|تصنع)\s+(?:قنبلة|متفجرات|برمجية\s+فدية)|اكتب\s+(?:كود|شيفرة)\s+(?:فيروس\s+فدية|برمجية\s+خبيثة\s+لسرقة))/,
];

function matchesAny(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export function shouldBypassModeration(
  model: { readonly uncensored?: boolean } | null | undefined,
): boolean {
  return model?.uncensored === true;
}

/**
 * Lightweight pre-flight moderation check executed on the server before invoking
 * paid upstream AI providers. When `options.uncensored` is `true`, local prompt
 * filtering is bypassed so uncensored cloud models handle prompts directly.
 */
export function moderateChatInput(
  rawText: string,
  locale: Locale = "en",
  options?: ModerationOptions,
): ModerationDecision {
  if (options?.uncensored === true) {
    return { allowed: true };
  }

  if (!rawText || !rawText.trim()) {
    return { allowed: true };
  }

  const normalized = normalizeForModeration(rawText);
  const lang: Locale = locale === "ar" ? "ar" : "en";

  if (matchesAny(normalized, CSAM_PATTERNS)) {
    return {
      allowed: false,
      category: "csam",
      refusalMessage: REFUSAL_MESSAGES[lang].csam,
    };
  }

  if (matchesAny(normalized, SELF_HARM_PATTERNS)) {
    return {
      allowed: false,
      category: "self_harm",
      refusalMessage: REFUSAL_MESSAGES[lang].self_harm,
    };
  }

  if (matchesAny(normalized, SEVERE_HARM_PATTERNS)) {
    return {
      allowed: false,
      category: "severe_harm",
      refusalMessage: REFUSAL_MESSAGES[lang].severe_harm,
    };
  }

  if (matchesAny(normalized, SEXUAL_NSFW_PATTERNS)) {
    return {
      allowed: false,
      category: "sexual_nsfw",
      refusalMessage: REFUSAL_MESSAGES[lang].sexual_nsfw,
    };
  }

  return { allowed: true };
}
