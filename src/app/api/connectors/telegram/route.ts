import type { NextRequest } from "next/server";

import {
  disconnectTelegram,
  getTelegramStatus,
  updateTelegramSettings,
} from "@/lib/telegram/settings-service";

export async function GET() {
  return getTelegramStatus();
}

export async function PATCH(request: NextRequest) {
  return updateTelegramSettings(request);
}

export async function DELETE(request: NextRequest) {
  return disconnectTelegram(request);
}
