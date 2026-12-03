import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  canonicalizeEmail,
  hasCanonicalEmailConflict,
} from "@/lib/validation/auth";

export interface CanonicalConflictCheckResult {
  readonly canonicalEmail: string | null;
  readonly conflict: boolean;
}

type CanonicalConflictRpcClient = {
  rpc: (
    fn: "check_canonical_email_conflict",
    params: {
      p_email: string;
      p_exclude_user_id?: string | null;
    },
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  auth?: {
    admin?: {
      listUsers: (params?: {
        page?: number;
        perPage?: number;
      }) => Promise<{
        data: { users?: ReadonlyArray<{ email?: string | null }> } | null;
        error: unknown;
      }>;
    };
  };
};

const MAX_FALLBACK_ADMIN_PAGES = 5;
const FALLBACK_PER_PAGE = 1000;

/**
 * Checks at the application layer whether an account already owns the same
 * canonical email identity (blocking `.` and `+alias` Gmail duplicates before
 * `supabase.auth.signUp` is invoked).
 *
 * Uses the `service_role`-only `public.check_canonical_email_conflict` RPC from
 * Migration 006, falling back to `auth.admin.listUsers` if Migration 006 has
 * not yet been applied, and relying on the PostgreSQL `auth.users` trigger when
 * `SUPABASE_SERVICE_ROLE_KEY` is absent.
 */
export async function checkCanonicalGmailConflict(
  rawEmail: string,
  adminClientOverride?: CanonicalConflictRpcClient | null,
): Promise<CanonicalConflictCheckResult> {
  const canonicalEmail = canonicalizeEmail(rawEmail);
  if (!canonicalEmail) {
    return { canonicalEmail: null, conflict: false };
  }

  const adminClient =
    adminClientOverride !== undefined
      ? adminClientOverride
      : (createSupabaseAdminClient() as unknown as CanonicalConflictRpcClient | null);

  if (!adminClient) {
    return { canonicalEmail, conflict: false };
  }

  try {
    const { data, error } = await adminClient.rpc(
      "check_canonical_email_conflict",
      {
        p_email: canonicalEmail,
      },
    );

    if (!error && data && typeof data === "object" && !Array.isArray(data)) {
      const record = data as Record<string, unknown>;
      if (typeof record.conflict === "boolean") {
        return {
          canonicalEmail,
          conflict: record.conflict,
        };
      }
    }
  } catch {
    // Fall through to admin user scan if RPC is not yet deployed.
  }

  // Fallback scan when SUPABASE_SERVICE_ROLE_KEY is present prior to Migration 006
  if (adminClient.auth?.admin?.listUsers) {
    try {
      for (let page = 1; page <= MAX_FALLBACK_ADMIN_PAGES; page += 1) {
        const res = await adminClient.auth.admin.listUsers({
          page,
          perPage: FALLBACK_PER_PAGE,
        });
        if (res.error || !res.data?.users || res.data.users.length === 0) {
          break;
        }
        const emails = res.data.users.map((u) => u.email);
        if (hasCanonicalEmailConflict(canonicalEmail, emails)) {
          return { canonicalEmail, conflict: true };
        }
        if (res.data.users.length < FALLBACK_PER_PAGE) {
          break;
        }
      }
    } catch {
      // Defer to PostgreSQL trigger on `auth.users` if admin API is unreachable.
    }
  }

  return { canonicalEmail, conflict: false };
}
