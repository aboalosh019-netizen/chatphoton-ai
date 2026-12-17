import type { NextRequest } from "next/server";

import { completeGitHubOAuth } from "@/lib/connectors/github-oauth";

export async function GET(request: NextRequest) {
  return completeGitHubOAuth(request);
}
