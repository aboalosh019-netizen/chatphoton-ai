import "server-only";

import { NextResponse, type NextRequest } from "next/server";

export type SameOriginCheckResult =
  | { readonly ok: true; readonly origin: string }
  | {
      readonly ok: false;
      readonly reason:
        | "MISSING_ORIGIN"
        | "INVALID_ORIGIN"
        | "CROSS_ORIGIN"
        | "CROSS_SITE_FETCH";
      readonly response: NextResponse;
    };

/**
 * Enforces strict same-origin protection for state-changing or cost-bearing
 * browser API endpoints (such as `POST /api/artifacts/repair`).
 *
 * Security invariants:
 * - Requires a valid, non-null `Origin` header matching `request.nextUrl.origin`.
 *   This also blocks opaque-origin (`Origin: null`) requests from sandboxed
 *   artifact iframes.
 * - When `Sec-Fetch-Site` is present, requires `"same-origin"` strictly.
 * - Rejects failures with HTTP `403` (`FORBIDDEN_ORIGIN`) without leaking
 *   internal server configuration.
 */
export function verifySameOriginRequest(
  request: Pick<NextRequest, "headers" | "nextUrl">,
): SameOriginCheckResult {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return {
      ok: false,
      reason: "CROSS_SITE_FETCH",
      response: NextResponse.json(
        {
          error: "FORBIDDEN_ORIGIN",
          message: "Cross-site requests are not permitted for this endpoint.",
        },
        { status: 403 },
      ),
    };
  }

  const rawOrigin = request.headers.get("origin")?.trim();
  if (!rawOrigin) {
    return {
      ok: false,
      reason: "MISSING_ORIGIN",
      response: NextResponse.json(
        {
          error: "FORBIDDEN_ORIGIN",
          message: "A valid same-origin Origin header is required.",
        },
        { status: 403 },
      ),
    };
  }

  if (rawOrigin.toLowerCase() === "null") {
    return {
      ok: false,
      reason: "INVALID_ORIGIN",
      response: NextResponse.json(
        {
          error: "FORBIDDEN_ORIGIN",
          message: "Opaque or sandboxed origins are not permitted.",
        },
        { status: 403 },
      ),
    };
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(rawOrigin);
  } catch {
    return {
      ok: false,
      reason: "INVALID_ORIGIN",
      response: NextResponse.json(
        {
          error: "FORBIDDEN_ORIGIN",
          message: "Invalid Origin header.",
        },
        { status: 403 },
      ),
    };
  }

  if (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") {
    return {
      ok: false,
      reason: "INVALID_ORIGIN",
      response: NextResponse.json(
        {
          error: "FORBIDDEN_ORIGIN",
          message: "Unsupported Origin protocol.",
        },
        { status: 403 },
      ),
    };
  }

  const expectedOrigin = request.nextUrl.origin;
  if (!expectedOrigin || parsedOrigin.origin !== expectedOrigin) {
    return {
      ok: false,
      reason: "CROSS_ORIGIN",
      response: NextResponse.json(
        {
          error: "FORBIDDEN_ORIGIN",
          message: "Cross-origin requests are not permitted for this endpoint.",
        },
        { status: 403 },
      ),
    };
  }

  return {
    ok: true,
    origin: parsedOrigin.origin,
  };
}
