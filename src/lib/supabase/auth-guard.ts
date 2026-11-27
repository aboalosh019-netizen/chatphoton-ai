import "server-only";

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { getMissingEnvKeys, isConfigured } from "@/lib/security/env";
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
