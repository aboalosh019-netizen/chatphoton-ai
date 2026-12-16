import type { NextRequest } from "next/server";

import { appendStudioProjectVersion } from "@/lib/studio/projects-service";

interface RouteContext {
  readonly params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  return appendStudioProjectVersion(request, id);
}
