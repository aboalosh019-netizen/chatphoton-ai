import type { NextRequest } from "next/server";

import { handleTelegramWebhook } from "@/lib/telegram/webhook";

/** The reply is generated after the response, within the same invocation. */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return handleTelegramWebhook(request);
}
