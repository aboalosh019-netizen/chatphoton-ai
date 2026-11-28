export const siteConfig = {
  name: "ChatPhoton AI",
  shortName: "ChatPhoton",
  domain: "chatphoton.ai",
  url: "https://chatphoton.ai",
  tagline: "Your Intelligence. One Interface.",
  description:
    "ChatPhoton AI is a multi-model AI assistant for desktop, Android, and iOS — combining Google Gemini, uncensored cloud models, live web search, and multimodal file intelligence in English and Arabic.",
  themeColorDark: "#121216",
  themeColorLight: "#fcfcfd",
} as const;

export type SiteConfig = typeof siteConfig;

/**
 * Resolves a safe canonical origin URL from `NEXT_PUBLIC_APP_URL` without throwing
 * on malformed or missing environment values.
 */
export function resolveAppBaseUrl(
  rawUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL,
): string {
  const trimmed = rawUrl?.trim();
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      // Fall back to canonical production domain
    }
  }
  return siteConfig.url;
}
