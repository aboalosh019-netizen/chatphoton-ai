import "server-only";

/**
 * Server-only output budget for `/studio` Project Builder requests.
 * Normal chat caps in `plans.ts` stay unchanged.
 */
export const STUDIO_MAX_OUTPUT_TOKENS = 16_384;

/**
 * Concise, token-efficient `/studio`-only instruction block (within 120–180 tokens).
 * Kept strictly isolated from shared chat system prompts and normal chat construction.
 */
export const STUDIO_SYSTEM_INSTRUCTION =
  "Project Builder: Output complete, runnable single-file HTML (<!DOCTYPE html>..</html>) in ```html—no placeholders, ellipses, or // rest of code (full Core v1 if large). No external fetches/assets, CDNs, <script src>, <link href>, Google Fonts, FontAwesome, Lucide, or external images (CSP); inline SVG icons, Tailwind only if preview provides it (else inline CSS), never tailwind.config. Wrap JS in DOMContentLoaded, null-check DOM nodes, guard window.Chart (inline fallback), and .destroy() prior charts first. No alert(), confirm(), or prompt(); use inline UI. For Arabic set <html lang=\"ar\" dir=\"rtl\"> and avoid mobile horizontal overflow. Limit prose outside HTML to 1-2 short sentences in user's language.";

/**
 * Resolves the trusted `/studio`-only system instruction for `/api/chat`.
 * Returns `undefined` for normal chat requests so normal chat prompts stay untouched.
 */
export function getStudioSystemInstruction(
  projectMode: boolean,
): string | undefined {
  return projectMode ? STUDIO_SYSTEM_INSTRUCTION : undefined;
}
