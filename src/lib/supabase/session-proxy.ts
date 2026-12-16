import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabasePublicConfig } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";

const GUEST_ONLY_PATHS = new Set(["/login", "/signup", "/forgot-password"]);

/**
 * Public legal, PWA, SEO, and OpenGraph routes that must remain accessible to
 * both unauthenticated visitors, signed-in users, and social/search crawlers.
 * /pricing is public per product decision (Decision C) for guest access and SEO.
 * /sw.js and /pwa-icon/* are public for PWA installation and Service Worker registration.
 */
const PUBLIC_ACCESS_PATHS = new Set([
  "/pricing",
  "/privacy",
  "/terms",
  "/manifest.webmanifest",
  "/robots.txt",
  "/sitemap.xml",
  "/opengraph-image",
  "/twitter-image",
  "/apple-icon",
  "/icon",
  "/icon.svg",
  "/sw.js",
]);

function isPublicMetadataOrLegalPath(pathname: string): boolean {
  if (PUBLIC_ACCESS_PATHS.has(pathname)) return true;
  return (
    pathname.startsWith("/opengraph-image") ||
    pathname.startsWith("/apple-icon") ||
    pathname.startsWith("/icon") ||
    pathname.startsWith("/pwa-icon/") ||
    // Static Studio preview libs: requested by a cookie-less sandboxed iframe.
    pathname.startsWith("/studio-libs/")
  );
}

function copyCookiesAndHeaders(
  source: NextResponse,
  target: NextResponse,
): NextResponse {
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
  const cacheControl = source.headers.get("Cache-Control");
  if (cacheControl) {
    target.headers.set("Cache-Control", cacheControl);
  }
  return target;
}

/**
 * Refreshes Supabase SSR auth cookies and enforces server-side route protection
 * when Supabase credentials are configured. Degrades cleanly to a pass-through
 * when `.env.local` is not yet populated so builds and setup previews succeed.
 */
export async function updateSessionAndGuardRoutes(
  request: NextRequest,
): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;

  if (isPublicMetadataOrLegalPath(pathname)) {
    return NextResponse.next({ request });
  }

  const config = getSupabasePublicConfig();
  if (!config) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(config.url, config.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        supabaseResponse = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          supabaseResponse.cookies.set(name, value, options);
        }
        for (const [key, value] of Object.entries(headers)) {
          supabaseResponse.headers.set(key, value);
        }
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // API endpoints return structured JSON 401s via `requireApiAuth()`, and
  // `/auth/callback` completes OAuth / email verification exchanges itself.
  if (pathname.startsWith("/api/") || pathname.startsWith("/auth/callback")) {
    return supabaseResponse;
  }

  // Signed-in users visiting guest auth screens redirect to the workspace.
  if (user && GUEST_ONLY_PATHS.has(pathname)) {
    const destination = request.nextUrl.clone();
    destination.pathname = "/";
    destination.search = "";
    return copyCookiesAndHeaders(
      supabaseResponse,
      NextResponse.redirect(destination),
    );
  }

  // Unauthenticated users visiting protected routes redirect to `/login`.
  if (!user && !GUEST_ONLY_PATHS.has(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    const intended = `${pathname}${search}`;
    if (intended && intended !== "/") {
      loginUrl.searchParams.set("next", intended);
    } else {
      loginUrl.search = "";
    }
    return copyCookiesAndHeaders(
      supabaseResponse,
      NextResponse.redirect(loginUrl),
    );
  }

  return supabaseResponse;
}
