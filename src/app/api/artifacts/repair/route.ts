import type { NextRequest } from "next/server";

import { handleArtifactRepairRequest } from "@/lib/artifacts/repair-service";

export async function POST(request: NextRequest) {
  return handleArtifactRepairRequest(request);
}
