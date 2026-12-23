import type { NextRequest } from "next/server";

import { startTelegramLink } from "@/lib/telegram/settings-service";

export async function POST(request: NextRequest) {
  return startTelegramLink(request);
}
