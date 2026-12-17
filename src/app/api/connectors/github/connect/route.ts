import type { NextRequest } from "next/server";

import { connectGitHubConnector } from "@/lib/connectors/github-service";

export async function POST(request: NextRequest) {
  return connectGitHubConnector(request);
}
