import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Server-only AES-256-GCM credential encryption for external user connectors.
 *
 * Security invariants:
 * - Uses Node built-in `node:crypto` (`aes-256-gcm`) with random 96-bit IVs and
 *   full 128-bit authentication tags.
 * - Strictly validates 32-byte hex (64 hex chars) or canonical RFC 4648 Base64
 *   keys from `process.env.CONNECTOR_ENCRYPTION_KEY` (and optional versioned
 *   `CONNECTOR_ENCRYPTION_KEY_V<n>` keys for rotation).
 * - Fails closed with `ConnectorConfigError` (`503 CONNECTOR_NOT_CONFIGURED`);
 *   never falls back to plaintext or hardcoded/default keys.
 * - Scrubs token-like secrets from error messages and log strings.
 */

export const AES_ALGORITHM = "aes-256-gcm" as const;
export const AES_KEY_BYTES = 32 as const;
export const AES_GCM_IV_BYTES = 12 as const;
export const AES_GCM_AUTH_TAG_BYTES = 16 as const;

export const CURRENT_CONNECTOR_KEY_VERSION = 1 as const;
const MIN_KEY_VERSION = 1;
const MAX_KEY_VERSION = 32767;

const HEX_EVEN_PATTERN = /^(?:[0-9a-fA-F]{2})+$/;
const STANDARD_BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const SENSITIVE_TOKEN_PATTERNS: readonly RegExp[] = [
  // GitHub classic PAT, fine-grained PAT, OAuth, user/server/refresh tokens
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{8,255}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{8,255}\b/g,
  // GitLab PAT, Google OAuth, generic sk- API keys
  /\bglpat-[A-Za-z0-9_-]{8,255}\b/g,
  /\bya29\.[A-Za-z0-9._-]{12,512}\b/g,
  /\bsk-[A-Za-z0-9_-]{12,255}\b/g,
  // Authorization headers (Bearer / token / Basic)
  /\b(?:Bearer|token|Basic)\s+[A-Za-z0-9._~+/=-]{8,512}/gi,
  // Query / key-value credential parameters
  /\b(access_token|refresh_token|client_secret|encrypted_token|connector_encryption_key|token)\s*([=:])\s*([^\s&"',;]+)/gi,
];

/**
 * Scrubs GitHub PATs, OAuth tokens, Bearer headers, and credential key-value
 * pairs from strings prior to error construction or server-side logging.
 */
export function scrubSensitiveTokens(input: string): string {
  if (!input) return input;
  let scrubbed = input;
  for (const pattern of SENSITIVE_TOKEN_PATTERNS) {
    if (pattern.source.startsWith("\\b(access_token")) {
      scrubbed = scrubbed.replace(pattern, "$1$2[REDACTED_TOKEN]");
    } else {
      scrubbed = scrubbed.replace(pattern, "[REDACTED_TOKEN]");
    }
  }
  return scrubbed;
}

/**
 * Formats an unknown thrown value into a log-safe string with all token-like
 * substrings scrubbed.
 */
export function formatSafeConnectorError(error: unknown): string {
  if (error instanceof Error) {
    return scrubSensitiveTokens(`${error.name}: ${error.message}`);
  }
  if (typeof error === "string") {
    return scrubSensitiveTokens(error);
  }
  return "Unknown connector error";
}

export type ConnectorConfigErrorReason =
  | "MISSING_KEY"
  | "INVALID_KEY_FORMAT"
  | "INVALID_KEY_LENGTH"
  | "UNSUPPORTED_KEY_VERSION";

/**
 * Typed configuration error thrown when `CONNECTOR_ENCRYPTION_KEY` (or a
 * requested `key_version`) is missing or invalid. Maps directly to HTTP
 * `503 CONNECTOR_NOT_CONFIGURED`.
 */
export class ConnectorConfigError extends Error {
  readonly code = "CONNECTOR_NOT_CONFIGURED" as const;
  readonly statusCode = 503 as const;
  readonly reason: ConnectorConfigErrorReason;

  constructor(reason: ConnectorConfigErrorReason, message: string) {
    super(scrubSensitiveTokens(message));
    this.name = "ConnectorConfigError";
    this.reason = reason;
  }
}

export function isConnectorConfigError(
  error: unknown,
): error is ConnectorConfigError {
  return error instanceof ConnectorConfigError;
}

export function toConnectorConfigHttpPayload(error: ConnectorConfigError): {
  readonly status: 503;
  readonly body: {
    readonly error: "CONNECTOR_NOT_CONFIGURED";
    readonly message: string;
  };
} {
  return {
    status: error.statusCode,
    body: {
      error: error.code,
      message: scrubSensitiveTokens(error.message),
    },
  };
}

/**
 * Thrown when AES-256-GCM authentication fails (tampered ciphertext, IV, or
 * authentication tag) or stored encrypted fields are malformed.
 */
export class ConnectorDecryptionError extends Error {
  readonly code = "CONNECTOR_DECRYPTION_FAILED" as const;
  readonly statusCode = 500 as const;

  constructor(message = "Failed to authenticate or decrypt connector credential.") {
    super(scrubSensitiveTokens(message));
    this.name = "ConnectorDecryptionError";
  }
}

/**
 * Thrown when attempting to encrypt an empty or invalid token value.
 */
export class ConnectorEncryptionInputError extends Error {
  readonly code = "INVALID_CONNECTOR_SECRET" as const;
  readonly statusCode = 400 as const;

  constructor(message = "Connector credential must be a non-empty string.") {
    super(scrubSensitiveTokens(message));
    this.name = "ConnectorEncryptionInputError";
  }
}

export interface EncryptedConnectorSecret {
  readonly encryptedToken: string;
  readonly iv: string;
  readonly authTag: string;
  readonly keyVersion: number;
}

export interface EncryptConnectorTokenOptions {
  readonly keyVersion?: number;
  readonly env?: NodeJS.ProcessEnv;
}

export interface DecryptConnectorTokenOptions {
  readonly env?: NodeJS.ProcessEnv;
}

function validateKeyVersion(keyVersion: number): void {
  if (
    !Number.isInteger(keyVersion) ||
    keyVersion < MIN_KEY_VERSION ||
    keyVersion > MAX_KEY_VERSION
  ) {
    throw new ConnectorConfigError(
      "UNSUPPORTED_KEY_VERSION",
      `Unsupported connector encryption key version (${String(keyVersion)}).`,
    );
  }
}

function readRawKeyForVersion(
  keyVersion: number,
  env: NodeJS.ProcessEnv,
): string | undefined {
  if (keyVersion === 1) {
    const primary = env.CONNECTOR_ENCRYPTION_KEY;
    if (typeof primary === "string" && primary.trim().length > 0) {
      return primary;
    }
    return env.CONNECTOR_ENCRYPTION_KEY_V1 ?? primary;
  }
  return env[`CONNECTOR_ENCRYPTION_KEY_V${keyVersion}`];
}

/**
 * Strictly parses and validates a 32-byte encryption key encoded as either
 * 64 hexadecimal characters or canonical RFC 4648 Base64 (44 characters).
 * Never logs or echoes the raw key value.
 */
export function parseConnectorEncryptionKey(
  rawKey: string | undefined,
  envVarLabel = "CONNECTOR_ENCRYPTION_KEY",
): Buffer {
  if (typeof rawKey !== "string" || rawKey.trim().length === 0) {
    throw new ConnectorConfigError(
      "MISSING_KEY",
      `${envVarLabel} is not configured on the server.`,
    );
  }

  const trimmed = rawKey.trim();

  // Reject `0x`-prefixed hex strings explicitly as an invalid format rather than
  // letting 64-char `0x...` strings fall through to Base64 length checks.
  if (/^0[xX][0-9a-fA-F]+$/.test(trimmed)) {
    throw new ConnectorConfigError(
      "INVALID_KEY_FORMAT",
      `${envVarLabel} must be raw 64-character hex without a 0x prefix, or canonical Base64.`,
    );
  }

  // 1. Even-length hexadecimal representation (32 bytes = 64 hex chars).
  // Note: 32-byte standard Base64 always ends with '=', so valid 32-byte Base64
  // never collides with pure hexadecimal strings.
  if (HEX_EVEN_PATTERN.test(trimmed)) {
    const decodedHex = Buffer.from(trimmed, "hex");
    if (decodedHex.byteLength !== AES_KEY_BYTES) {
      decodedHex.fill(0);
      throw new ConnectorConfigError(
        "INVALID_KEY_LENGTH",
        `${envVarLabel} must decode to exactly ${AES_KEY_BYTES} bytes (received ${decodedHex.byteLength} bytes).`,
      );
    }
    return decodedHex;
  }

  // 2. Canonical RFC 4648 standard Base64 representation.
  if (
    trimmed.length >= 4 &&
    trimmed.length % 4 === 0 &&
    STANDARD_BASE64_PATTERN.test(trimmed)
  ) {
    const decodedBase64 = Buffer.from(trimmed, "base64");
    // Enforce canonical Base64 round-trip to reject non-zero trailing padding bits.
    if (decodedBase64.toString("base64") !== trimmed) {
      decodedBase64.fill(0);
      throw new ConnectorConfigError(
        "INVALID_KEY_FORMAT",
        `${envVarLabel} is not canonical hex or Base64.`,
      );
    }
    if (decodedBase64.byteLength !== AES_KEY_BYTES) {
      const actualBytes = decodedBase64.byteLength;
      decodedBase64.fill(0);
      throw new ConnectorConfigError(
        "INVALID_KEY_LENGTH",
        `${envVarLabel} must decode to exactly ${AES_KEY_BYTES} bytes (received ${actualBytes} bytes).`,
      );
    }
    return decodedBase64;
  }

  throw new ConnectorConfigError(
    "INVALID_KEY_FORMAT",
    `${envVarLabel} must be a valid 32-byte hex or Base64 string.`,
  );
}

function resolveKeyForVersion(
  keyVersion: number,
  env: NodeJS.ProcessEnv,
): Buffer {
  validateKeyVersion(keyVersion);
  const label =
    keyVersion === 1
      ? "CONNECTOR_ENCRYPTION_KEY"
      : `CONNECTOR_ENCRYPTION_KEY_V${keyVersion}`;
  const rawKey = readRawKeyForVersion(keyVersion, env);
  return parseConnectorEncryptionKey(rawKey, label);
}

/**
 * Returns `true` only when the active connector encryption key is present and
 * strictly valid (32-byte hex or Base64).
 */
export function isConnectorEncryptionConfigured(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  let key: Buffer | undefined;
  try {
    key = resolveKeyForVersion(CURRENT_CONNECTOR_KEY_VERSION, env);
    return true;
  } catch {
    return false;
  } finally {
    key?.fill(0);
  }
}

function decodeStrictBase64Field(value: unknown, fieldName: string): Buffer {
  if (typeof value !== "string") {
    throw new ConnectorDecryptionError(`Invalid ${fieldName} encoding.`);
  }
  const trimmed = value.trim();
  if (
    trimmed.length < 4 ||
    trimmed.length % 4 !== 0 ||
    !STANDARD_BASE64_PATTERN.test(trimmed)
  ) {
    throw new ConnectorDecryptionError(`Malformed Base64 in ${fieldName}.`);
  }
  const decoded = Buffer.from(trimmed, "base64");
  if (decoded.byteLength === 0 || decoded.toString("base64") !== trimmed) {
    throw new ConnectorDecryptionError(`Non-canonical Base64 in ${fieldName}.`);
  }
  return decoded;
}

/**
 * Encrypts a connector access token on the server with AES-256-GCM using a
 * fresh 96-bit random IV and a 128-bit authentication tag.
 */
export function encryptConnectorToken(
  plaintextToken: string,
  options?: EncryptConnectorTokenOptions,
): EncryptedConnectorSecret {
  if (typeof plaintextToken !== "string" || plaintextToken.trim().length === 0) {
    throw new ConnectorEncryptionInputError();
  }

  const keyVersion = options?.keyVersion ?? CURRENT_CONNECTOR_KEY_VERSION;
  const env = options?.env ?? process.env;
  const key = resolveKeyForVersion(keyVersion, env);

  try {
    const iv = randomBytes(AES_GCM_IV_BYTES);
    const cipher = createCipheriv(AES_ALGORITHM, key, iv, {
      authTagLength: AES_GCM_AUTH_TAG_BYTES,
    });

    const ciphertext = Buffer.concat([
      cipher.update(plaintextToken, "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return {
      encryptedToken: ciphertext.toString("base64"),
      iv: iv.toString("base64"),
      authTag: authTag.toString("base64"),
      keyVersion,
    };
  } finally {
    key.fill(0);
  }
}

/**
 * Authenticates and decrypts an AES-256-GCM encrypted connector secret using
 * the key matching `secret.keyVersion`. Fails closed on any key issue or
 * ciphertext/IV/tag tampering.
 */
export function decryptConnectorToken(
  secret: EncryptedConnectorSecret,
  options?: DecryptConnectorTokenOptions,
): string {
  if (!secret || typeof secret !== "object") {
    throw new ConnectorDecryptionError("Missing encrypted connector payload.");
  }

  const env = options?.env ?? process.env;
  const key = resolveKeyForVersion(secret.keyVersion, env);

  try {
    const iv = decodeStrictBase64Field(secret.iv, "token_iv");
    if (iv.byteLength !== AES_GCM_IV_BYTES) {
      throw new ConnectorDecryptionError(
        `Invalid token_iv length (expected ${AES_GCM_IV_BYTES} bytes).`,
      );
    }

    const authTag = decodeStrictBase64Field(secret.authTag, "token_auth_tag");
    if (authTag.byteLength !== AES_GCM_AUTH_TAG_BYTES) {
      throw new ConnectorDecryptionError(
        `Invalid token_auth_tag length (expected ${AES_GCM_AUTH_TAG_BYTES} bytes).`,
      );
    }

    const ciphertext = decodeStrictBase64Field(
      secret.encryptedToken,
      "encrypted_token",
    );

    try {
      const decipher = createDecipheriv(AES_ALGORITHM, key, iv, {
        authTagLength: AES_GCM_AUTH_TAG_BYTES,
      });
      decipher.setAuthTag(authTag);

      const decrypted = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      const plaintext = decrypted.toString("utf8");
      decrypted.fill(0);

      if (plaintext.trim().length === 0) {
        throw new ConnectorDecryptionError();
      }
      return plaintext;
    } catch (error) {
      if (error instanceof ConnectorDecryptionError) {
        throw error;
      }
      throw new ConnectorDecryptionError();
    }
  } finally {
    key.fill(0);
  }
}

const INTEGRITY_HKDF_INFO = "chatphoton:connector-integrity:v1";
const INTEGRITY_HEX_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Computes a server-keyed HMAC-SHA256 (hex) over `message` using a subkey
 * derived via HKDF-SHA256 from the active `CONNECTOR_ENCRYPTION_KEY`
 * (domain-separated by `purpose`). Used to seal server-minted records (such as
 * edit proposals) so that rows tampered through owner-writable RLS policies
 * are detected before any external write. Fails closed with
 * `ConnectorConfigError` when the key is missing or invalid.
 */
export function computeConnectorIntegrityMac(
  purpose: string,
  message: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (typeof purpose !== "string" || purpose.trim().length === 0) {
    throw new ConnectorEncryptionInputError("Integrity purpose is required.");
  }
  const key = resolveKeyForVersion(CURRENT_CONNECTOR_KEY_VERSION, env);
  const subkey = Buffer.from(
    hkdfSync(
      "sha256",
      key,
      Buffer.alloc(0),
      `${INTEGRITY_HKDF_INFO}:${purpose}`,
      32,
    ),
  );
  try {
    return createHmac("sha256", subkey).update(message, "utf8").digest("hex");
  } finally {
    key.fill(0);
    subkey.fill(0);
  }
}

/**
 * Constant-time verification of a hex MAC produced by
 * `computeConnectorIntegrityMac`. Returns `false` on any malformed input;
 * still throws `ConnectorConfigError` when the key is unavailable.
 */
export function verifyConnectorIntegrityMac(
  purpose: string,
  message: string,
  macHex: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (typeof macHex !== "string" || !INTEGRITY_HEX_PATTERN.test(macHex)) {
    return false;
  }
  const expected = Buffer.from(
    computeConnectorIntegrityMac(purpose, message, env),
    "hex",
  );
  const actual = Buffer.from(macHex, "hex");
  return (
    expected.byteLength === actual.byteLength &&
    timingSafeEqual(expected, actual)
  );
}
