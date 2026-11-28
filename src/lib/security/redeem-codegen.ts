import "server-only";

import { randomBytes } from "node:crypto";

/**
 * 32-character unambiguous uppercase alphabet (`2^5` length -> zero modulo bias
 * when masking random bytes with `& 0x1f`). Excludes `0`, `O`, `1`, `I` so codes
 * shared manually are easy to read and type on mobile keyboards.
 */
const PHOTON_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Generates a single cryptographically random `PHOTON-XXXX-XXXX` activation code.
 */
export function generatePhotonRedeemCode(): string {
  const bytes = randomBytes(8);
  let partA = "";
  let partB = "";
  for (let i = 0; i < 4; i += 1) {
    partA += PHOTON_CODE_ALPHABET[bytes[i]! & 0x1f];
    partB += PHOTON_CODE_ALPHABET[bytes[i + 4]! & 0x1f];
  }
  return `PHOTON-${partA}-${partB}`;
}

export function generatePhotonRedeemCodeBatch(count: number): string[] {
  const bounded = Math.min(Math.max(Math.trunc(count), 1), 100);
  const unique = new Set<string>();
  while (unique.size < bounded) {
    unique.add(generatePhotonRedeemCode());
  }
  return [...unique];
}
