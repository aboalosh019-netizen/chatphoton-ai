import type { NextRequest } from "next/server";

import { rejectGitHubProposal } from "@/lib/connectors/github-service";

interface RouteContext {
  readonly params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  return rejectGitHubProposal(request, id);
}
