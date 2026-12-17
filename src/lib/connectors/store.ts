import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  decryptConnectorToken,
  isConnectorConfigError,
} from "@/lib/connectors/crypto";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Server-only access to `public.user_connectors` through the caller's
 * user-scoped (RLS) Supabase client. Every query is additionally filtered by
 * the session-derived `userId`; client-supplied identifiers are never used.
 */

/** Postgres / PostgREST codes meaning Migration 009 is not applied yet. */
const MISSING_SCHEMA_CODES = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);

export interface DbErrorLike {
  readonly code?: string;
  readonly message?: string;
}

export function isMissingConnectorSchemaError(
  error: DbErrorLike | null | undefined,
): boolean {
  return Boolean(error?.code && MISSING_SCHEMA_CODES.has(error.code));
}

/** Non-secret columns only: safe to read for status responses. */
export const CONNECTOR_PUBLIC_COLUMNS =
  "auth_type, account_login, account_avatar_url, scopes, updated_at";

const CONNECTOR_SECRET_COLUMNS =
  "account_login, encrypted_token, token_iv, token_auth_tag, key_version";

export type ConnectorCredentialFailureCode =
  | "CONNECTOR_UNAVAILABLE"
  | "CONNECTOR_NOT_CONNECTED"
  | "CONNECTOR_NOT_CONFIGURED"
  | "CONNECTOR_AUTH_INVALID"
  | "DB_READ_FAILED";

export type ConnectorCredentialResult =
  | {
      readonly ok: true;
      readonly accessToken: string;
      readonly accountLogin: string;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: ConnectorCredentialFailureCode;
      readonly message: string;
    };

export const CONNECTOR_FAILURE_MESSAGES: Record<ConnectorCredentialFailureCode, string> = {
  CONNECTOR_UNAVAILABLE: "Connectors are not available yet on this server.",
  CONNECTOR_NOT_CONNECTED: "GitHub is not connected. Connect a GitHub token first.",
  CONNECTOR_NOT_CONFIGURED: "The GitHub connector is not configured on the server.",
  CONNECTOR_AUTH_INVALID:
    "The stored GitHub credential could not be used. Please reconnect GitHub.",
  DB_READ_FAILED: "Failed to read connector settings.",
};

function failure(
  status: number,
  code: ConnectorCredentialFailureCode,
): ConnectorCredentialResult {
  return { ok: false, status, code, message: CONNECTOR_FAILURE_MESSAGES[code] };
}

/**
 * Loads and decrypts the authenticated user's GitHub credential.
 * The decrypted token stays server-side and is never logged or returned.
 */
export async function loadGitHubConnectorCredential(
  supabase: SupabaseClient<Database>,
  userId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ConnectorCredentialResult> {
  const { data, error } = await supabase
    .from("user_connectors")
    .select(CONNECTOR_SECRET_COLUMNS)
    .eq("user_id", userId)
    .eq("provider", "github")
    .maybeSingle();

  if (error) {
    return isMissingConnectorSchemaError(error)
      ? failure(503, "CONNECTOR_UNAVAILABLE")
      : failure(500, "DB_READ_FAILED");
  }
  if (!data) return failure(409, "CONNECTOR_NOT_CONNECTED");

  try {
    const accessToken = decryptConnectorToken(
      {
        encryptedToken: data.encrypted_token,
        iv: data.token_iv,
        authTag: data.token_auth_tag,
        keyVersion: data.key_version,
      },
      { env },
    );
    return { ok: true, accessToken, accountLogin: data.account_login };
  } catch (err) {
    // Tampered/undecryptable ciphertext: require reconnecting (never surface details).
    return isConnectorConfigError(err)
      ? failure(503, "CONNECTOR_NOT_CONFIGURED")
      : failure(409, "CONNECTOR_AUTH_INVALID");
  }
}
