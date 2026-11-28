import { NextResponse } from "next/server";
import { connection } from "next/server";

import { OpenAICompatibleProvider } from "@/lib/ai/openai-compatible-provider";
import { isConfigured } from "@/lib/security/env";

/**
 * Lightweight production readiness probe (`GET /api/health`).
 * Exposes ONLY boolean configuration flags — never secrets, API keys, emails, or URLs.
 */
export async function GET() {
  try {
    await connection();
  } catch {
    // Invoked outside a Next.js request store (e.g. direct unit-test execution).
  }

  let supabaseConfigured = false;
  let geminiConfigured = false;
  let cloudModelsConfigured = false;

  try {
    supabaseConfigured = isConfigured.supabase() === true;
    geminiConfigured = isConfigured.gemini() === true;
    cloudModelsConfigured =
      new OpenAICompatibleProvider().isConfigured() === true;
  } catch {
    // Malformed env configuration degrades flags cleanly to false without echoing values.
  }

  return NextResponse.json(
    {
      status: "ok" as const,
      timestamp: new Date().toISOString(),
      services: {
        supabaseConfigured,
        geminiConfigured,
        cloudModelsConfigured,
      },
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
