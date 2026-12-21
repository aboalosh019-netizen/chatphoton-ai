import type { NextRequest } from "next/server";

import { createStudioProject, listStudioProjects } from "@/lib/studio/projects-service";

export async function GET() {
  return listStudioProjects();
}

export async function POST(request: NextRequest) {
  return createStudioProject(request);
}
