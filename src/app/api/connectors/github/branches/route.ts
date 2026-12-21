import type { NextRequest } from "next/server";

import { listGitHubConnectorBranches } from "@/lib/connectors/github-service";

export async function GET(request: NextRequest) {
  return listGitHubConnectorBranches(request);
}
