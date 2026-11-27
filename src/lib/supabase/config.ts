export interface SupabasePublicConfig {
  readonly url: string;
  readonly anonKey: string;
}

/**
 * Reads the public Supabase URL and anon key using static property references
 * so Next.js can inline them in browser and proxy bundles. Returns `null`
 * cleanly when `.env.local` has not yet been populated.
 */
export function getSupabasePublicConfig(): SupabasePublicConfig | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const rawAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (!rawUrl || !rawAnonKey) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
  } catch {
    return null;
  }

  return {
    url: rawUrl,
    anonKey: rawAnonKey,
  };
}
