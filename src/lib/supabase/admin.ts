import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { getServerEnv, isConfigured } from "@/lib/security/env";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Creates a server-only Supabase client authenticated with `SUPABASE_SERVICE_ROLE_KEY`.
 * Used strictly inside protected admin Route Handlers (`/api/admin/*`) after
 * `requireAdminAuth()` has verified the caller's session email against `ADMIN_EMAILS`.
 */
export function createSupabaseAdminClient(): SupabaseClient<Database> | null {
  if (!isConfigured.supabaseAdmin()) {
    return null;
  }

  const env = getServerEnv();
  if (
    !env.NEXT_PUBLIC_SUPABASE_URL ||
    !env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return null;
  }

  return createClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
}
