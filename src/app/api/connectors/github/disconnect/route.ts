import type { NextRequest } from "next/server";

import { disconnectGitHubConnector } from "@/lib/connectors/github-service";

export async function DELETE(request: NextRequest) {
  return disconnectGitHubConnector(request);
}
