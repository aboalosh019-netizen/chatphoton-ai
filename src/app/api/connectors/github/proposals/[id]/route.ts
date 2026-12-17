import { getGitHubProposal } from "@/lib/connectors/github-service";

interface RouteContext {
  readonly params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  return getGitHubProposal(id);
}
