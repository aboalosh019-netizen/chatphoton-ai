/**
 * Optional runtime libraries for Project Studio (Tailwind v4 browser build and
 * Chart.js).
 *
 * - Live preview / "Open in New Tab": local same-origin tags (`/studio-libs/*`)
 *   so the app CSP (`script-src 'self'`) allows them. Never stored or shown.
 * - Downloaded `.html`: public CDN tags, so the file renders when opened
 *   outside the app.
 *
 * Pure string helpers, no DOM access.
 */

export const STUDIO_LIBS_PATH = "/studio-libs";
const TAILWIND_LOCAL = "tailwind-browser.js";
const CHART_LOCAL = "chart.umd.min.js";

/** Keep in sync with the vendored versions in `public/studio-libs/README.md`. */
export const TAILWIND_CDN_URL = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5";
export const CHART_CDN_URL = "https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js";

const TAILWIND_SCRIPT_TAG =
  /<script\b[^>]*\bsrc\s*=\s*["'][^"']*tailwind[^"']*["'][^>]*>\s*<\/script\s*>/gi;
const CHART_SCRIPT_TAG =
  /<script\b[^>]*\bsrc\s*=\s*["'][^"']*\/chart(?:\.umd)?(?:\.min)?\.js[^"']*["'][^>]*>\s*<\/script\s*>/gi;

const CLASS_ATTRIBUTE = /\bclass(?:Name)?\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const STYLE_BLOCK = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;

/** Variants that are practically never used as vanilla class names. */
const VARIANT_PREFIX =
  /^(?:(?:sm|md|lg|xl|2xl|dark|hover|focus|active|group-hover|disabled|odd|even|motion-reduce|print):)+/;

const UTILITY =
  /^-?(?:(?:bg|text|border|ring|from|to|via|fill|stroke|shadow|outline|divide|accent)-(?:[a-z]+-\d{2,3}(?:\/\d+)?|white|black|transparent|current|\[[^\]]+\])|(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y|w|h|size|min-w|min-h|max-w|max-h|inset|top|left|right|bottom|z|col-span|row-span|grid-cols|grid-rows|basis|order)-(?:\d+(?:\.\d+)?|px|auto|full|screen|min|max|fit|\d+\/\d+|\d?xl|\[[^\]]+\])|rounded-(?:none|sm|md|lg|xl|2xl|3xl|full|[trbl]|t[lr]|b[lr])(?:-[a-z0-9]+)?|text-(?:xs|sm|base|lg|xl|[2-9]xl)|font-(?:thin|light|normal|medium|semibold|bold|extrabold|black|sans|serif|mono)|leading-[a-z0-9.]+|tracking-[a-z]+|items-(?:start|end|center|baseline|stretch)|justify-(?:start|end|center|between|around|evenly)|flex-(?:row|col|wrap|1|auto|none)|opacity-\d+|border-(?:[trblxy]|\d+)|shadow-(?:sm|md|lg|xl|2xl|none)|transition-[a-z]+|duration-\d+|overflow-(?:hidden|auto|x-auto|y-auto)|object-(?:cover|contain))$/;

/** Distinct Tailwind-style utility tokens needed before we treat a page as Tailwind. */
const MIN_UTILITY_TOKENS = 3;
/** "Substantial" hand-written CSS, in characters. */
const SUBSTANTIAL_CUSTOM_CSS_CHARS = 1000;
/** With substantial custom CSS, only a clearly utility-driven page gets Tailwind. */
const UTILITY_HEAVY_TOKENS = 8;

function countUtilityTokens(html: string): number {
  const seen = new Set<string>();
  for (const match of html.matchAll(CLASS_ATTRIBUTE)) {
    const value = match[1] ?? match[2] ?? "";
    for (const token of value.split(/\s+/)) {
      if (!token || token.length > 60) continue;
      const base = token.replace(/^!/, "");
      const variant = VARIANT_PREFIX.exec(base);
      if (variant || UTILITY.test(base)) seen.add(token);
    }
  }
  return seen.size;
}

function customCssLength(html: string): number {
  let total = 0;
  for (const match of html.matchAll(STYLE_BLOCK)) {
    if (/text\/tailwindcss/i.test(match[1] ?? "")) continue;
    total += (match[2] ?? "").length;
  }
  return total;
}

/**
 * `true` when the page is written with Tailwind utility classes. Bare
 * `class="..."` attributes and pages dominated by their own CSS do not count,
 * so Tailwind's Preflight reset cannot break vanilla-CSS pages.
 */
export function usesTailwind(html: string): boolean {
  if (
    /<style\b[^>]*type\s*=\s*["']text\/tailwindcss["']/i.test(html) ||
    /@import\s+["']tailwindcss/i.test(html)
  ) {
    return true;
  }
  const utilities = countUtilityTokens(html);
  if (utilities < MIN_UTILITY_TOKENS) return false;
  if (customCssLength(html) >= SUBSTANTIAL_CUSTOM_CSS_CHARS && utilities < UTILITY_HEAVY_TOKENS) {
    return false;
  }
  return true;
}

/** `true` when the page calls Chart.js without defining its own `Chart`. */
export function usesChartJs(html: string): boolean {
  if (/\b(?:class|function)\s+Chart\b|\b(?:const|let|var)\s+Chart\b|window\.Chart\s*=/.test(html)) {
    return false;
  }
  return /\bnew\s+Chart\s*\(|\bChart\.(?:register|defaults)\b/.test(html);
}

function hasMatch(html: string, pattern: RegExp): boolean {
  return new RegExp(pattern.source, pattern.flags.replace("g", "")).test(html);
}

/** Inserts `snippet` right after `<head>` (or `<html>` / doctype / start). */
function insertAtHeadStart(html: string, snippet: string): string {
  for (const pattern of [/<head(?:\s[^>]*)?>/i, /<html(?:\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
    const match = pattern.exec(html);
    if (match) {
      const end = match.index + match[0].length;
      return `${html.slice(0, end)}${snippet}${html.slice(end)}`;
    }
  }
  return `${snippet}${html}`;
}

/** Replaces every match with `tag` once and drops further duplicates. */
function replaceScriptTags(html: string, pattern: RegExp, tag: string): string {
  let first = true;
  return html.replace(pattern, () => {
    if (first) {
      first = false;
      return tag;
    }
    return "";
  });
}

function isHttpOrigin(origin: string): boolean {
  return /^https?:\/\/[^\s"'<>\\]+$/.test(origin);
}

/**
 * Preview-only: adds local library tags to a single-line prefix (line numbers
 * stay identical to the displayed code) and rewrites CDN tags the CSP blocks.
 * Returns `html` unchanged without a valid `origin`.
 */
export function injectStudioPreviewLibs(html: string, origin: string): string {
  if (!html || !isHttpOrigin(origin)) return html;
  const base = `${origin.replace(/\/+$/, "")}${STUDIO_LIBS_PATH}`;
  const tailwindTag = `<script data-studio-lib="tailwind" src="${base}/${TAILWIND_LOCAL}"></script>`;
  const chartTag = `<script data-studio-lib="chart" src="${base}/${CHART_LOCAL}"></script>`;

  let out = html;
  let prefix = "";

  if (hasMatch(out, TAILWIND_SCRIPT_TAG)) {
    out = replaceScriptTags(out, TAILWIND_SCRIPT_TAG, tailwindTag);
  } else if (usesTailwind(out)) {
    prefix += tailwindTag;
  }

  if (hasMatch(out, CHART_SCRIPT_TAG)) {
    out = replaceScriptTags(out, CHART_SCRIPT_TAG, chartTag);
  } else if (usesChartJs(out)) {
    prefix += chartTag;
  }

  return prefix ? insertAtHeadStart(out, prefix) : out;
}

/**
 * Download-only: when the project relies on Tailwind / Chart.js and has no
 * script tag for them, adds public CDN tags so the file works outside the app.
 * Existing tags are left untouched.
 */
export function injectStudioDownloadLibs(html: string): string {
  if (!html) return html;
  let snippet = "";
  if (!hasMatch(html, TAILWIND_SCRIPT_TAG) && usesTailwind(html)) {
    snippet += `<script src="${TAILWIND_CDN_URL}"></script>\n`;
  }
  if (!hasMatch(html, CHART_SCRIPT_TAG) && usesChartJs(html)) {
    snippet += `<script src="${CHART_CDN_URL}"></script>\n`;
  }
  return snippet ? insertAtHeadStart(html, `\n${snippet}`) : html;
}
