import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, IBM_Plex_Sans_Arabic } from "next/font/google";
import type { ReactNode } from "react";

import { SkipLink } from "@/components/a11y/skip-link";
import { TermsModal } from "@/components/legal/terms-modal";
import { LocaleProvider } from "@/components/providers/locale-provider";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SWRegistration } from "@/components/providers/sw-registration";
import { resolveAppBaseUrl, siteConfig } from "@/config/site";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

const plexArabic = IBM_Plex_Sans_Arabic({
  variable: "--font-plex-arabic",
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const resolvedAppOrigin = resolveAppBaseUrl();

export const metadata: Metadata = {
  metadataBase: new URL(resolvedAppOrigin),
  title: {
    default: `${siteConfig.name} — ${siteConfig.tagline}`,
    template: `%s | ${siteConfig.name}`,
  },
  description: siteConfig.description,
  applicationName: siteConfig.name,
  manifest: "/manifest.webmanifest",
  keywords: [
    "ChatPhoton AI",
    "multi-model AI assistant",
    "Google Gemini",
    "Qwen",
    "Dolphin 12B",
    "Arabic AI chat",
    "multimodal AI",
  ],
  alternates: {
    canonical: "/",
  },
  verification: {
    google: "e_-aoJ1KtMIFyxvkx_MHjQjV3RsF9S-zMdv8AwOq0RY",
  },
  appleWebApp: {
    capable: true,
    title: siteConfig.name,
    statusBarStyle: "black-translucent",
  },
  openGraph: {
    title: `${siteConfig.name} — ${siteConfig.tagline}`,
    description: siteConfig.description,
    url: resolvedAppOrigin,
    siteName: siteConfig.name,
    locale: "en_US",
    alternateLocale: ["ar_SA"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: `${siteConfig.name} — ${siteConfig.tagline}`,
    description: siteConfig.description,
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  colorScheme: "dark light",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: siteConfig.themeColorDark },
    {
      media: "(prefers-color-scheme: light)",
      color: siteConfig.themeColorLight,
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="en"
      dir="ltr"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${plexArabic.variable} h-full`}
    >
      <body className="flex min-h-dvh flex-col">
        <ThemeProvider>
          <LocaleProvider>
            <TooltipProvider delayDuration={300}>
              <SkipLink />
              {children}
              <TermsModal />
              <Toaster position="top-center" />
              <SWRegistration />
            </TooltipProvider>
          </LocaleProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
