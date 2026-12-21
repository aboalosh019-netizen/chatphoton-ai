import type { NextRequest } from "next/server";

import { startGitHubOAuth } from "@/lib/connectors/github-oauth";

export async function GET(request: NextRequest) {
  return startGitHubOAuth(request);
}
