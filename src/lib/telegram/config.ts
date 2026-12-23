import "server-only";

import { z } from "zod";

/**
 * Telegram settings are parsed apart from `getServerEnv()` so a missing or
 * malformed value only disables Telegram and never the rest of the server.
 */
const telegramEnvSchema = z.object({
  botToken: z.string().trim().regex(/^\d+:[A-Za-z0-9_-]{30,}$/),
  botUsername: z
    .string()
    .trim()
    .transform((value) => value.replace(/^@/, ""))
    .pipe(z.string().regex(/^[A-Za-z0-9_]{5,32}$/)),
  // Telegram allows 1-256 characters from this set; require a strong value.
  webhookSecret: z.string().trim().regex(/^[A-Za-z0-9_-]{32,256}$/),
});

export type TelegramConfig = z.infer<typeof telegramEnvSchema>;

export function getTelegramConfig(
  env: NodeJS.ProcessEnv = process.env,
): TelegramConfig | null {
  const parsed = telegramEnvSchema.safeParse(
    {
      botToken: env.TELEGRAM_BOT_TOKEN,
      botUsername: env.TELEGRAM_BOT_USERNAME,
      webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,
    },
    { reportInput: false },
  );
  return parsed.success ? parsed.data : null;
}
