import type { NextRequest } from "next/server";

import {
  deleteStudioProject,
  getStudioProject,
  updateStudioProject,
} from "@/lib/studio/projects-service";

interface RouteContext {
  readonly params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  return getStudioProject(id);
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  return updateStudioProject(request, id);
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  return deleteStudioProject(id);
}
