"use client";

import { useLocale } from "@/components/providers/locale-provider";

export const MAIN_CONTENT_ID = "main-content";

/**
 * Keyboard "skip to main content" link (WCAG 2.4.1). Visually hidden until
 * focused; targets the element carrying `id={MAIN_CONTENT_ID}`.
 */
export function SkipLink() {
  const { t } = useLocale();
  return (
    <a href={`#${MAIN_CONTENT_ID}`} className="cp-skip-link">
      {t.skipToContentLabel}
    </a>
  );
}
