import "server-only";

import { z } from "zod";

const TELEGRAM_API_TIMEOUT_MS = 10_000;

export type TelegramApiResult =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly description: string };

export interface TelegramApi {
  call(
    method: string,
    params: Readonly<Record<string, unknown>>,
  ): Promise<TelegramApiResult>;
}

const responseSchema = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  description: z.string().optional(),
});

/**
 * Minimal Bot API client. The token is part of the request URL, so raw fetch
 * errors are never logged or returned.
 */
export function createTelegramApi(
  botToken: string,
  fetchImpl: typeof fetch = fetch,
): TelegramApi {
  return {
    async call(method, params) {
      try {
        const response = await fetchImpl(
          `https://api.telegram.org/bot${botToken}/${method}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(params),
            signal: AbortSignal.timeout(TELEGRAM_API_TIMEOUT_MS),
          },
        );
        const parsed = responseSchema.safeParse(await response.json());
        if (parsed.success && parsed.data.ok) {
          return { ok: true, result: parsed.data.result };
        }
        return {
          ok: false,
          description:
            (parsed.success && parsed.data.description) ||
            `HTTP ${response.status}`,
        };
      } catch {
        return { ok: false, description: "Telegram request failed" };
      }
    },
  };
}
