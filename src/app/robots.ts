import type { MetadataRoute } from "next";

import { resolveAppBaseUrl } from "@/config/site";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = resolveAppBaseUrl();

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/pricing", "/privacy", "/terms"],
        disallow: ["/admin", "/api/", "/auth/"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
