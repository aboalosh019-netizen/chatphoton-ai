import { randomBytes } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AES_GCM_AUTH_TAG_BYTES,
  AES_GCM_IV_BYTES,
  AES_KEY_BYTES,
  CURRENT_CONNECTOR_KEY_VERSION,
  ConnectorConfigError,
  ConnectorDecryptionError,
  ConnectorEncryptionInputError,
  decryptConnectorToken,
  encryptConnectorToken,
  formatSafeConnectorError,
  isConnectorConfigError,
  isConnectorEncryptionConfigured,
  scrubSensitiveTokens,
  toConnectorConfigHttpPayload,
} from "@/lib/connectors/crypto";

function buildSyntheticPat(suffix = "fixture01"): string {
  return ["ghp", `unitTestSyntheticCredential_${suffix}`].join("_");
}

function buildSyntheticFineGrainedPat(suffix = "fixture02"): string {
  return ["github", "pat", `unitTestSyntheticFineGrained_${suffix}`].join("_");
}

function flipFirstByteBase64(encoded: string): string {
  const buf = Buffer.from(encoded, "base64");
  buf[0] = (buf[0] ?? 0) ^ 0xff;
  return buf.toString("base64");
}

describe("src/lib/connectors/crypto — AES-256-GCM credential encryption", () => {
  beforeEach(() => {
    vi.stubEnv("CONNECTOR_ENCRYPTION_KEY", "");
    vi.stubEnv("CONNECTOR_ENCRYPTION_KEY_V1", "");
    vi.stubEnv("CONNECTOR_ENCRYPTION_KEY_V2", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("AES-256-GCM round-trip & key_version rotation", () => {
    it("encrypts and decrypts credentials round-trip with a 32-byte hex key", () => {
      const hexKey = randomBytes(AES_KEY_BYTES).toString("hex");
      vi.stubEnv("CONNECTOR_ENCRYPTION_KEY", hexKey);

      const token = buildSyntheticPat("hexRoundTrip");
      const encrypted = encryptConnectorToken(token);

      expect(encrypted.keyVersion).toBe(CURRENT_CONNECTOR_KEY_VERSION);
      expect(Buffer.from(encrypted.iv, "base64").byteLength).toBe(
        AES_GCM_IV_BYTES,
      );
      expect(Buffer.from(encrypted.authTag, "base64").byteLength).toBe(
        AES_GCM_AUTH_TAG_BYTES,
      );
      expect(isConnectorEncryptionConfigured()).toBe(true);

      const decrypted = decryptConnectorToken(encrypted);
      expect(decrypted).toBe(token);
    });

    it("encrypts and decrypts credentials round-trip with a 32-byte Base64 key (including UTF-8)", () => {
      const base64Key = randomBytes(AES_KEY_BYTES).toString("base64");
      vi.stubEnv("CONNECTOR_ENCRYPTION_KEY", base64Key);

      const token = `${buildSyntheticFineGrainedPat("b64")}:عربي-🚀`;
      const encrypted = encryptConnectorToken(token);
      const decrypted = decryptConnectorToken(encrypted);

      expect(decrypted).toBe(token);
    });

    it("generates distinct random IVs and ciphertexts for identical tokens", () => {
      vi.stubEnv(
        "CONNECTOR_ENCRYPTION_KEY",
        randomBytes(AES_KEY_BYTES).toString("hex"),
      );

      const token = buildSyntheticPat("nonceUniqueness");
      const first = encryptConnectorToken(token);
      const second = encryptConnectorToken(token);

      expect(first.iv).not.toBe(second.iv);
      expect(first.encryptedToken).not.toBe(second.encryptedToken);
      expect(decryptConnectorToken(first)).toBe(token);
      expect(decryptConnectorToken(second)).toBe(token);
    });

    it("supports key_version rotation while continuing to decrypt v1 records", () => {
      const v1Key = randomBytes(AES_KEY_BYTES).toString("hex");
      const v2Key = randomBytes(AES_KEY_BYTES).toString("base64");
      vi.stubEnv("CONNECTOR_ENCRYPTION_KEY", v1Key);
      vi.stubEnv("CONNECTOR_ENCRYPTION_KEY_V2", v2Key);

      const v1Token = buildSyntheticPat("v1Record");
      const v2Token = buildSyntheticPat("v2Record");

      const v1Encrypted = encryptConnectorToken(v1Token, { keyVersion: 1 });
      const v2Encrypted = encryptConnectorToken(v2Token, { keyVersion: 2 });

      expect(v1Encrypted.keyVersion).toBe(1);
      expect(v2Encrypted.keyVersion).toBe(2);
      expect(decryptConnectorToken(v1Encrypted)).toBe(v1Token);
      expect(decryptConnectorToken(v2Encrypted)).toBe(v2Token);

      // Cross-version mismatch must fail authentication
      expect(() =>
        decryptConnectorToken({ ...v2Encrypted, keyVersion: 1 }),
      ).toThrow(ConnectorDecryptionError);
    });

    it("fails closed with 503 CONNECTOR_NOT_CONFIGURED for unconfigured or invalid key_version", () => {
      vi.stubEnv(
        "CONNECTOR_ENCRYPTION_KEY",
        randomBytes(AES_KEY_BYTES).toString("hex"),
      );

      expect(() =>
        encryptConnectorToken(buildSyntheticPat("missingV3"), { keyVersion: 3 }),
      ).toThrow(ConnectorConfigError);

      expect(() =>
        encryptConnectorToken(buildSyntheticPat("zeroVersion"), {
          keyVersion: 0,
        }),
      ).toThrow(ConnectorConfigError);
    });
  });

  describe("tampered ciphertext & IV rejection", () => {
    it("rejects tampered ciphertext", () => {
      vi.stubEnv(
        "CONNECTOR_ENCRYPTION_KEY",
        randomBytes(AES_KEY_BYTES).toString("hex"),
      );

      const encrypted = encryptConnectorToken(buildSyntheticPat("tamperCipher"));
      const tampered = {
        ...encrypted,
        encryptedToken: flipFirstByteBase64(encrypted.encryptedToken),
      };

      expect(() => decryptConnectorToken(tampered)).toThrow(
        ConnectorDecryptionError,
      );
    });

    it("rejects tampered or wrong-length IV", () => {
      vi.stubEnv(
        "CONNECTOR_ENCRYPTION_KEY",
        randomBytes(AES_KEY_BYTES).toString("hex"),
      );

      const encrypted = encryptConnectorToken(buildSyntheticPat("tamperIv"));

      expect(() =>
        decryptConnectorToken({
          ...encrypted,
          iv: flipFirstByteBase64(encrypted.iv),
        }),
      ).toThrow(ConnectorDecryptionError);

      expect(() =>
        decryptConnectorToken({
          ...encrypted,
          iv: randomBytes(16).toString("base64"),
        }),
      ).toThrow(ConnectorDecryptionError);
    });

    it("rejects decryption with a different 32-byte key", () => {
      const keyA = randomBytes(AES_KEY_BYTES).toString("hex");
      const keyB = randomBytes(AES_KEY_BYTES).toString("hex");

      const encrypted = encryptConnectorToken(buildSyntheticPat("wrongKey"), {
        env: { NODE_ENV: "test", CONNECTOR_ENCRYPTION_KEY: keyA },
      });

      expect(() =>
        decryptConnectorToken(encrypted, {
          env: { NODE_ENV: "test", CONNECTOR_ENCRYPTION_KEY: keyB },
        }),
      ).toThrow(ConnectorDecryptionError);
    });
  });

  describe("tampered authentication tag rejection", () => {
    it("rejects flipped bits in the authentication tag", () => {
      vi.stubEnv(
        "CONNECTOR_ENCRYPTION_KEY",
        randomBytes(AES_KEY_BYTES).toString("base64"),
      );

      const encrypted = encryptConnectorToken(buildSyntheticPat("tamperTag"));
      const tampered = {
        ...encrypted,
        authTag: flipFirstByteBase64(encrypted.authTag),
      };

      expect(() => decryptConnectorToken(tampered)).toThrow(
        ConnectorDecryptionError,
      );
    });

    it("rejects truncated short authentication tags and malformed Base64 tags", () => {
      vi.stubEnv(
        "CONNECTOR_ENCRYPTION_KEY",
        randomBytes(AES_KEY_BYTES).toString("hex"),
      );

      const encrypted = encryptConnectorToken(buildSyntheticPat("shortTag"));
      const truncatedTag = Buffer.from(encrypted.authTag, "base64")
        .subarray(0, 8)
        .toString("base64");

      expect(() =>
        decryptConnectorToken({
          ...encrypted,
          authTag: truncatedTag,
        }),
      ).toThrow(ConnectorDecryptionError);

      expect(() =>
        decryptConnectorToken({
          ...encrypted,
          authTag: "not-valid-base64!!!",
        }),
      ).toThrow(ConnectorDecryptionError);
    });
  });

  describe("missing encryption key", () => {
    it("fails closed with ConnectorConfigError mapped to HTTP 503 CONNECTOR_NOT_CONFIGURED", () => {
      expect(isConnectorEncryptionConfigured()).toBe(false);

      for (const rawKey of [undefined, "", "   \t\n  "]) {
        let caught: unknown;
        try {
          encryptConnectorToken(buildSyntheticPat("noKey"), {
            env: { NODE_ENV: "test", CONNECTOR_ENCRYPTION_KEY: rawKey },
          });
        } catch (error) {
          caught = error;
        }

        expect(isConnectorConfigError(caught)).toBe(true);
        const configErr = caught as ConnectorConfigError;
        expect(configErr.code).toBe("CONNECTOR_NOT_CONFIGURED");
        expect(configErr.statusCode).toBe(503);
        expect(configErr.reason).toBe("MISSING_KEY");

        const http = toConnectorConfigHttpPayload(configErr);
        expect(http.status).toBe(503);
        expect(http.body.error).toBe("CONNECTOR_NOT_CONFIGURED");
      }
    });

    it("fails closed on decrypt when CONNECTOR_ENCRYPTION_KEY is removed", () => {
      const validKey = randomBytes(AES_KEY_BYTES).toString("hex");
      const encrypted = encryptConnectorToken(buildSyntheticPat("removedKey"), {
        env: { NODE_ENV: "test", CONNECTOR_ENCRYPTION_KEY: validKey },
      });

      expect(() =>
        decryptConnectorToken(encrypted, {
          env: { NODE_ENV: "test", CONNECTOR_ENCRYPTION_KEY: undefined },
        }),
      ).toThrow(ConnectorConfigError);
    });
  });

  describe("invalid key format", () => {
    it("rejects non-hex/non-Base64 strings and malformed Base64 without leaking key input", () => {
      const nonCanonical32ByteBase64 = `${"A".repeat(42)}B=`;
      const invalidFormatInputs = [
        "plain-text-passphrase-not-encoded!",
        "this-is-not-a-valid-key",
        "0x" + "ab".repeat(31),
        "abc",
        "AAAA===",
        nonCanonical32ByteBase64,
      ];

      for (const badKey of invalidFormatInputs) {
        let caught: unknown;
        try {
          encryptConnectorToken(buildSyntheticPat("badFormat"), {
            env: { NODE_ENV: "test", CONNECTOR_ENCRYPTION_KEY: badKey },
          });
        } catch (error) {
          caught = error;
        }

        expect(caught).toBeInstanceOf(ConnectorConfigError);
        const err = caught as ConnectorConfigError;
        expect(err.code).toBe("CONNECTOR_NOT_CONFIGURED");
        expect(err.statusCode).toBe(503);
        expect(err.reason).toBe("INVALID_KEY_FORMAT");
        expect(err.message).not.toContain(badKey);
      }
    });
  });

  describe("invalid key length", () => {
    it("rejects valid hex and Base64 keys that do not decode to exactly 32 bytes", () => {
      const wrongByteLengths = [8, 16, 24, 31, 33, 48, 64];

      for (const byteLen of wrongByteLengths) {
        const wrongHex = randomBytes(byteLen).toString("hex");
        const wrongBase64 = randomBytes(byteLen).toString("base64");

        for (const candidate of [wrongHex, wrongBase64]) {
          let caught: unknown;
          try {
            encryptConnectorToken(buildSyntheticPat("badLength"), {
              env: { NODE_ENV: "test", CONNECTOR_ENCRYPTION_KEY: candidate },
            });
          } catch (error) {
            caught = error;
          }

          expect(caught).toBeInstanceOf(ConnectorConfigError);
          const err = caught as ConnectorConfigError;
          expect(err.code).toBe("CONNECTOR_NOT_CONFIGURED");
          expect(err.statusCode).toBe(503);
          expect(err.reason).toBe("INVALID_KEY_LENGTH");
          expect(err.message).not.toContain(candidate);
        }
      }
    });
  });

  describe("no plaintext fallback & sensitive token scrubbing", () => {
    it("never stores plaintext or raw Base64-encoded token and rejects empty tokens", () => {
      vi.stubEnv(
        "CONNECTOR_ENCRYPTION_KEY",
        randomBytes(AES_KEY_BYTES).toString("hex"),
      );

      const rawToken = buildSyntheticPat("neverPlaintextSecret");
      const rawTokenBase64 = Buffer.from(rawToken, "utf8").toString("base64");

      const encrypted = encryptConnectorToken(rawToken);
      expect(encrypted.encryptedToken).not.toBe(rawToken);
      expect(encrypted.encryptedToken).not.toContain(rawToken);
      expect(encrypted.encryptedToken).not.toBe(rawTokenBase64);
      expect(JSON.stringify(encrypted)).not.toContain(rawToken);

      expect(() => encryptConnectorToken("")).toThrow(
        ConnectorEncryptionInputError,
      );
      expect(() => encryptConnectorToken("   ")).toThrow(
        ConnectorEncryptionInputError,
      );
    });

    it("scrubs token-like substrings from error messages and log output", () => {
      const pat = buildSyntheticPat("leakCheck99");
      const finePat = buildSyntheticFineGrainedPat("leakCheck88");
      const oauthTok = ["gho", "syntheticOAuthSecretValue123456"].join("_");

      const rawLog = `Upstream failure for ${pat}, ${finePat}, Authorization: Bearer ${oauthTok}, url?access_token=${oauthTok}`;
      const scrubbed = scrubSensitiveTokens(rawLog);

      expect(scrubbed).not.toContain(pat);
      expect(scrubbed).not.toContain(finePat);
      expect(scrubbed).not.toContain(oauthTok);
      expect(scrubbed).toContain("[REDACTED_TOKEN]");

      const err = new ConnectorDecryptionError(`Failed token ${pat}`);
      expect(err.message).not.toContain(pat);
      expect(formatSafeConnectorError(new Error(`Header token ${pat}`))).not.toContain(
        pat,
      );
    });
  });
});
