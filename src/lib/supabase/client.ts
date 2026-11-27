"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabasePublicConfig } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";

let browserClientSingleton: SupabaseClient<Database> | null = null;

/**
 * Creates (or reuses) a typed browser Supabase client.
 * Returns `null` when `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`
 * are not configured yet so the UI can display setup guidance without crashing.
 */
export function createSupabaseBrowserClient(): SupabaseClient<Database> | null {
  const config = getSupabasePublicConfig();
  if (!config) return null;

  browserClientSingleton ??= createBrowserClient<Database>(
    config.url,
    config.anonKey,
  );
  return browserClientSingleton;
}
