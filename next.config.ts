import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";

export const SECURITY_HEADERS = [
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
  {
    key: "X-DNS-Prefetch-Control",
    value: "on",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
] as const;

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
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [...SECURITY_HEADERS],
      },
    ];
  },
};

export default nextConfig;
