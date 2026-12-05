import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merge conditional class names and resolve Tailwind conflicts. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

const TIME_UNITS: Array<[number, string, string]> = [
  [60, "second", "ثانية"],
  [60, "minute", "دقيقة"],
  [24, "hour", "ساعة"],
  [7, "day", "يوم"],
  [4.345, "week", "أسبوع"],
  [12, "month", "شهر"],
  [Infinity, "year", "سنة"],
];

function getLocaleStrings(locale: "en" | "ar") {
  if (locale === "ar") {
    return {
      justNow: "الآن",
      ago: "مضت",
      in: "خلال",
    };
  }
  return {
    justNow: "just now",
    ago: "ago",
    in: "in",
  };
}

export function formatDistanceToNow(
  date: Date,
  locale: "en" | "ar" = "en",
): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const isFuture = diffMs < 0;
  const absMs = Math.abs(diffMs);

  if (absMs < 1000) {
    return getLocaleStrings(locale).justNow;
  }

  let remaining = absMs / 1000;
  let unitIndex = 0;
  const { ago, in: inStr } = getLocaleStrings(locale);

  for (const [threshold, , ] of TIME_UNITS) {
    if (remaining < threshold || threshold === Infinity) {
      break;
    }
    remaining /= threshold;
    unitIndex++;
  }

  const value = Math.floor(remaining);
  const timeUnit = TIME_UNITS[unitIndex] ?? [Infinity, "year", "سنة"];
  const [, unitEn, unitAr] = timeUnit;
  const unit = locale === "ar" ? unitAr : unitEn;

  if (locale === "ar") {
    return isFuture ? `${inStr} ${value} ${unit}` : `منذ ${value} ${unit}`;
  }
  return isFuture ? `${inStr} ${value} ${unit}${value !== 1 ? "s" : ""}` : `${value} ${unit}${value !== 1 ? "s" : ""} ${ago}`;
}
