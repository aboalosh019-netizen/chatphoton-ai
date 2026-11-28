import type { MetadataRoute } from "next";

import { resolveAppBaseUrl } from "@/config/site";

const STATIC_LAUNCH_TIMESTAMP = "2026-11-28T00:00:00.000Z";

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = resolveAppBaseUrl();

  return [
    {
      url: `${baseUrl}/`,
      lastModified: STATIC_LAUNCH_TIMESTAMP,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: `${baseUrl}/pricing`,
      lastModified: STATIC_LAUNCH_TIMESTAMP,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${baseUrl}/privacy`,
      lastModified: STATIC_LAUNCH_TIMESTAMP,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${baseUrl}/terms`,
      lastModified: STATIC_LAUNCH_TIMESTAMP,
      changeFrequency: "monthly",
      priority: 0.5,
    },
  ];
}
