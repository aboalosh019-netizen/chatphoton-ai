import { getGitHubConnectorStatus } from "@/lib/connectors/github-service";

export async function GET() {
  return getGitHubConnectorStatus();
}
