/**
 * Preview-only runtime error bridge for Project Studio.
 *
 * The catcher script and local library tags (Tailwind / Chart.js) are injected
 * into the iframe `srcDoc` ONLY. The code shown in the Code view or copied is
 * never modified; downloads only gain public CDN tags (see `studio-libs.ts`).
 */

import { injectStudioPreviewLibs } from "@/components/studio/studio-libs";

export const STUDIO_PREVIEW_ERROR_TYPE = "studio-preview-error";
const MAX_MESSAGE_CHARS = 300;
const MAX_FIX_ERRORS = 5;

export interface StudioPreviewError {
  readonly message: string;
  readonly line: number;
}

/** Single-line (keeps srcDoc line numbers identical to the displayed code). */
const CATCHER_SCRIPT =
  `<script data-studio-catcher>(function(){var T="${STUDIO_PREVIEW_ERROR_TYPE}";` +
  `function s(m,l){try{window.parent.postMessage({type:T,message:String(m).slice(0,${MAX_MESSAGE_CHARS}),line:Number(l)||0},"*")}catch(_){}}` +
  `window.addEventListener("error",function(e){if(e&&e.message)s(e.message,e.lineno)});` +
  `window.addEventListener("unhandledrejection",function(e){var r=e&&e.reason;s("Unhandled rejection: "+(r&&r.message?r.message:r),0)});` +
  `})();</script>`;

/** Returns `html` with the error catcher injected as early as possible. */
export function injectPreviewErrorCatcher(html: string): string {
  for (const pattern of [/<head(?:\s[^>]*)?>/i, /<html(?:\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
    const match = pattern.exec(html);
    if (match) {
      const end = match.index + match[0].length;
      return `${html.slice(0, end)}${CATCHER_SCRIPT}${html.slice(end)}`;
    }
  }
  return `${CATCHER_SCRIPT}${html}`;
}

/** Full live-preview document: local libs plus the error catcher. */
export function buildPreviewDocument(html: string, origin: string): string {
  return injectPreviewErrorCatcher(injectStudioPreviewLibs(html, origin));
}

/** Validates an untrusted `postMessage` payload from the preview iframe. */
export function parsePreviewError(data: unknown): StudioPreviewError | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== STUDIO_PREVIEW_ERROR_TYPE) return null;
  if (typeof record.message !== "string" || !record.message.trim()) return null;
  const line = typeof record.line === "number" && Number.isFinite(record.line) ? record.line : 0;
  return {
    message: record.message.trim().slice(0, MAX_MESSAGE_CHARS),
    line: Math.max(0, Math.floor(line)),
  };
}

export function previewErrorKey(error: StudioPreviewError): string {
  return `${error.line}:${error.message}`;
}

/** Builds the prompt that sends the exact runtime error(s) to the agent. */
export function buildFixPrompt(
  intro: string,
  errors: readonly StudioPreviewError[],
): string {
  const lines = errors
    .slice(0, MAX_FIX_ERRORS)
    .map((e) => `- ${e.message}${e.line > 0 ? ` (line ${e.line})` : ""}`);
  return `${intro}\n${lines.join("\n")}`;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

/**
 * Wrapper page for "Open in New Tab". A Blob URL shares this app's origin, so
 * the generated project stays inside a sandboxed (opaque-origin) iframe rather
 * than running directly with the app's origin.
 */
export function buildStandaloneViewerDocument(
  html: string,
  title: string,
  origin = "",
): string {
  const projectHtml = injectStudioPreviewLibs(html, origin);
  const safeTitle = title.replace(/[<>&"]/g, "");
  return (
    `<!DOCTYPE html><html><head><meta charset="utf-8" />` +
    `<meta name="viewport" content="width=device-width, initial-scale=1" />` +
    `<title>${safeTitle}</title>` +
    `<style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;width:100%;height:100%;border:0}</style>` +
    `</head><body><iframe sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock allow-popups" ` +
    `srcdoc="${escapeAttribute(projectHtml)}"></iframe></body></html>`
  );
}
