export const siteConfig = {
  name: "ChatPhoton AI",
  domain: "chatphoton.ai",
  url: "https://chatphoton.ai",
  tagline: "Your Intelligence. One Interface.",
  description:
    "ChatPhoton AI is a multi-model AI assistant for desktop, Android, and iOS — one focused interface for all your intelligence.",
} as const;

export type SiteConfig = typeof siteConfig;
