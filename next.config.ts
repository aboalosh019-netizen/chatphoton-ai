import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";

/**
 * NOTE: dev/build scripts use `--webpack`. This project is developed on
 * Android (Termux, platform "android"), where Next.js has no native SWC
 * bindings and falls back to WASM bindings, which do not support Turbopack.
 * Tailwind CSS is therefore wired through PostCSS (see postcss.config.mjs),
 * which works with both Webpack and Turbopack (e.g. on Vercel).
 */
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["@google/genai"],
  // Pin tracing to this project so stray lockfiles in parent directories
  // (e.g. the Termux home directory) are never used as the workspace root.
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
};

export default nextConfig;
