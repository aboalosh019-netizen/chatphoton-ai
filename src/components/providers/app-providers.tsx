"use client";

import type { ReactNode } from "react";

import { SkipLink } from "@/components/a11y/skip-link";
import { LocaleProvider } from "@/components/providers/locale-provider";
import { ScreenshotGuard } from "@/components/providers/screenshot-guard";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";

/**
 * Single client boundary for the root layout. Composing the providers and the
 * locale-aware `SkipLink` here keeps `RootLayout` (a Server Component) free of
 * direct lazy client-reference elements, which crashed under `next dev` with
 * `cacheComponents` ("Element type is invalid ... promise that resolves to
 * undefined").
 */
export function AppProviders({ children }: { readonly children: ReactNode }) {
  return (
    <ThemeProvider>
      <LocaleProvider>
        <TooltipProvider delayDuration={300}>
          <SkipLink />
          {children}
          <ScreenshotGuard />
        </TooltipProvider>
      </LocaleProvider>
    </ThemeProvider>
  );
}
