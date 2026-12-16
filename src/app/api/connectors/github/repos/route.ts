import type { NextRequest } from "next/server";

import { listGitHubConnectorRepos } from "@/lib/connectors/github-service";

export async function GET(request: NextRequest) {
  return listGitHubConnectorRepos(request);
}
