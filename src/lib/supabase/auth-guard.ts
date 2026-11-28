import "server-only";

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import {
  getMissingEnvKeys,
  isAdminEmail,
  isConfigured,
} from "@/lib/security/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ApiAuthResult =
  | {
      readonly ok: true;
      readonly user: User;
      readonly supabase: SupabaseClient<Database>;
    }
  | {
      readonly ok: false;
      readonly response: NextResponse;
    };

export type AdminApiAuthResult =
  | {
      readonly ok: true;
      readonly user: User;
      readonly supabase: SupabaseClient<Database>;
      readonly adminSupabase: SupabaseClient<Database>;
    }
  | {
      readonly ok: false;
      readonly response: NextResponse;
    };

/**
 * Authoritative server-side API guard (AGENTS.md Rule 2):
 * - Verifies the active session via `supabase.auth.getUser()`.
 * - Never trusts client-supplied `user_id` parameters.
 * - Returns 503 with missing variable names when Supabase is not configured.
 */
export async function requireApiAuth(): Promise<ApiAuthResult> {
  if (!isConfigured.supabase()) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "SUPABASE_NOT_CONFIGURED",
          message:
            "Supabase environment variables are not configured on the server.",
          missingKeys: getMissingEnvKeys("supabase"),
        },
        { status: 503 },
      ),
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "SUPABASE_NOT_CONFIGURED" },
        { status: 503 },
      ),
    };
  }

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "UNAUTHORIZED",
          message: "Authentication required.",
        },
        { status: 401 },
      ),
    };
  }

  return {
    ok: true,
    user: data.user,
    supabase,
  };
}

export interface AdminAuthDependencies {
  readonly resolveApiAuth?: () => Promise<ApiAuthResult>;
  readonly rawAdminEmails?: string;
  readonly resolveAdminClient?: () => SupabaseClient<Database> | null;
}

/**
 * Strict server-side administrator guard:
 *  1. Verifies an authenticated Supabase user session (`401` if unauthenticated).
 *  2. Checks the verified session email against `ADMIN_EMAILS` (`403 FORBIDDEN` if absent/mismatch).
 *  3. Ensures `SUPABASE_SERVICE_ROLE_KEY` is configured (`503` with missing keys if unset).
 */
export async function requireAdminAuth(
  deps?: AdminAuthDependencies,
): Promise<AdminApiAuthResult> {
  const auth = await (deps?.resolveApiAuth
    ? deps.resolveApiAuth()
    : requireApiAuth());

  if (!auth.ok) {
    return auth;
  }

  if (!isAdminEmail(auth.user.email, deps?.rawAdminEmails)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "FORBIDDEN",
          message: "Administrator access required.",
        },
        { status: 403 },
      ),
    };
  }

  const adminSupabase = deps?.resolveAdminClient
    ? deps.resolveAdminClient()
    : createSupabaseAdminClient();

  if (!adminSupabase) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "SUPABASE_ADMIN_NOT_CONFIGURED",
          message:
            "SUPABASE_SERVICE_ROLE_KEY is required on the server for administrator operations.",
          missingKeys: getMissingEnvKeys("supabaseAdmin"),
        },
        { status: 503 },
      ),
    };
  }

  return {
    ok: true,
    user: auth.user,
    supabase: auth.supabase,
    adminSupabase,
  };
}
