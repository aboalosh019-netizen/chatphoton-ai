import { describe, expect, it } from "vitest";

import {
  injectStudioDownloadLibs,
  injectStudioPreviewLibs,
  usesChartJs,
  usesTailwind,
} from "@/components/studio/studio-libs";
import {
  buildPreviewDocument,
  buildStandaloneViewerDocument,
} from "@/components/studio/studio-preview-bridge";

const ORIGIN = "https://app.example.com";

const TAILWIND_PAGE = `<!DOCTYPE html>
<html><head><title>t</title></head>
<body class="bg-slate-900 text-white"><div class="flex items-center gap-4 px-6 py-4 md:px-10 rounded-xl"></div></body></html>`;

const VANILLA_PAGE = `<!DOCTYPE html>
<html><head><title>v</title><style>${"body{margin:0}.card{padding:8px}".repeat(60)}</style></head>
<body><div class="card hero container flex grid hidden"></div></body></html>`;

const CHART_PAGE = `<!DOCTYPE html>
<html><head><title>c</title></head>
<body><canvas id="c"></canvas><script>new Chart(document.getElementById("c"), {type:"bar",data:{}});</script></body></html>`;

describe("usesTailwind", () => {
  it("detects real utility classes", () => {
    expect(usesTailwind(TAILWIND_PAGE)).toBe(true);
  });

  it("ignores bare class attributes and generic names", () => {
    expect(usesTailwind('<div class="card hero flex grid hidden block"></div>')).toBe(false);
    expect(usesTailwind("<p>no classes</p>")).toBe(false);
  });

  it("needs several distinct utilities", () => {
    expect(usesTailwind('<div class="px-4 py-2"></div>')).toBe(false);
    expect(usesTailwind('<div class="px-4 py-2 rounded-lg"></div>')).toBe(true);
  });

  it("skips pages with substantial custom CSS and few utilities", () => {
    const page = VANILLA_PAGE.replace('class="card', 'class="px-4 py-2 rounded-lg card');
    expect(usesTailwind(page)).toBe(false);
  });

  it("still enables utility-heavy pages that also carry custom CSS", () => {
    const utilities = Array.from({ length: 10 }, (_, i) => `p-${i + 1}`).join(" ");
    const page = VANILLA_PAGE.replace('class="card', `class="${utilities} card`);
    expect(usesTailwind(page)).toBe(true);
  });

  it("detects Tailwind-specific style blocks", () => {
    expect(usesTailwind('<style type="text/tailwindcss">@theme{--color-x:red}</style>')).toBe(true);
  });
});

describe("usesChartJs", () => {
  it("detects Chart usage but not a locally defined Chart", () => {
    expect(usesChartJs(CHART_PAGE)).toBe(true);
    expect(usesChartJs("class Chart {} new Chart(1)")).toBe(false);
    expect(usesChartJs("<p>chart</p>")).toBe(false);
  });
});

describe("injectStudioPreviewLibs", () => {
  it("adds local tags on one line without changing the stored source", () => {
    const original = `${TAILWIND_PAGE}`;
    const out = injectStudioPreviewLibs(TAILWIND_PAGE, ORIGIN);
    expect(out).toContain(`src="${ORIGIN}/studio-libs/tailwind-browser.js"`);
    expect(out.split("\n")).toHaveLength(TAILWIND_PAGE.split("\n").length);
    expect(TAILWIND_PAGE).toBe(original);
    expect(TAILWIND_PAGE).not.toContain("studio-libs");
  });

  it("adds both libraries when both are used", () => {
    const html = CHART_PAGE.replace("<body>", '<body class="bg-slate-900 p-4 text-sm">');
    const out = injectStudioPreviewLibs(html, ORIGIN);
    expect(out).toContain("/studio-libs/tailwind-browser.js");
    expect(out).toContain("/studio-libs/chart.umd.min.js");
  });

  it("injects Chart.js only when used", () => {
    expect(injectStudioPreviewLibs(CHART_PAGE, ORIGIN)).toContain("chart.umd.min.js");
    expect(injectStudioPreviewLibs(CHART_PAGE, ORIGIN)).not.toContain("tailwind-browser");
  });

  it("leaves vanilla pages untouched", () => {
    expect(injectStudioPreviewLibs(VANILLA_PAGE, ORIGIN)).toBe(VANILLA_PAGE);
  });

  it("rewrites CDN tags (blocked by CSP) to local files, no duplicates", () => {
    const html = `<html><head><script src="https://cdn.tailwindcss.com"></script>
<script src="https://cdn.jsdelivr.net/npm/chart.js"></script></head><body></body></html>`;
    const out = injectStudioPreviewLibs(html, ORIGIN);
    expect(out).not.toContain("cdn.tailwindcss.com");
    expect(out).not.toContain("jsdelivr");
    expect(out.match(/tailwind-browser\.js/g)).toHaveLength(1);
    expect(out.match(/chart\.umd\.min\.js/g)).toHaveLength(1);
  });

  it("is idempotent and ignores invalid origins", () => {
    const once = injectStudioPreviewLibs(TAILWIND_PAGE, ORIGIN);
    expect(injectStudioPreviewLibs(once, ORIGIN)).toBe(once);
    expect(injectStudioPreviewLibs(TAILWIND_PAGE, "")).toBe(TAILWIND_PAGE);
    expect(injectStudioPreviewLibs(TAILWIND_PAGE, 'javascript:"x')).toBe(TAILWIND_PAGE);
  });

  it("handles partial streaming documents without a head", () => {
    const partial = '<div class="px-4 py-2 rounded-lg">';
    expect(injectStudioPreviewLibs(partial, ORIGIN).startsWith("<script")).toBe(true);
  });

  it("is used by the preview document and the Open-in-New-Tab wrapper", () => {
    expect(buildPreviewDocument(TAILWIND_PAGE, ORIGIN)).toContain("studio-libs/tailwind-browser.js");
    expect(buildPreviewDocument(TAILWIND_PAGE, ORIGIN)).toContain("data-studio-catcher");
    const viewer = buildStandaloneViewerDocument(TAILWIND_PAGE, "t", ORIGIN);
    expect(viewer).toContain("studio-libs/tailwind-browser.js");
    expect(viewer).not.toContain("allow-same-origin");
    expect(buildStandaloneViewerDocument(TAILWIND_PAGE, "t")).not.toContain("studio-libs");
  });
});

describe("injectStudioDownloadLibs", () => {
  it("adds public CDN tags when the project relies on the libraries", () => {
    const out = injectStudioDownloadLibs(TAILWIND_PAGE);
    expect(out).toContain("https://cdn.jsdelivr.net/npm/@tailwindcss/browser@");
    expect(out).not.toContain("studio-libs");
    const chart = injectStudioDownloadLibs(CHART_PAGE);
    expect(chart).toContain("chart.js@4.6.3/dist/chart.umd.min.js");
  });

  it("keeps existing tags and vanilla pages untouched", () => {
    expect(injectStudioDownloadLibs(VANILLA_PAGE)).toBe(VANILLA_PAGE);
    const withTag = TAILWIND_PAGE.replace(
      "</head>",
      '<script src="https://cdn.tailwindcss.com"></script></head>',
    );
    expect(injectStudioDownloadLibs(withTag)).toBe(withTag);
  });
});
