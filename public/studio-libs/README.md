# Studio preview libraries (vendored, MIT)

Served same-origin so the app CSP (`script-src 'self'`) allows them inside the
sandboxed Studio preview. Injected into the live preview only, never into the
stored or displayed source code.

- `tailwind-browser.js` — `@tailwindcss/browser` 4.3.5 (`dist/index.global.js`)
- `chart.umd.min.js` — `chart.js` 4.6.3 (`dist/chart.umd.min.js`)

Keep these versions in sync with the CDN URLs in
`src/components/studio/studio-libs.ts` (used for downloaded files).
