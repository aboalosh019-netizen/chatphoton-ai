// Registers the Telegram webhook. Run once after each change of URL or secret:
//   node --env-file=.env.local scripts/telegram-webhook.mjs
// Reads TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and NEXT_PUBLIC_APP_URL.

// Keep in sync with `telegramUpdateSchema` in src/lib/telegram/updates.ts.
const ALLOWED_UPDATES = [
  "message",
  "callback_query",
  "business_connection",
  "business_message",
];

const { TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, NEXT_PUBLIC_APP_URL } = process.env;

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_WEBHOOK_SECRET || !NEXT_PUBLIC_APP_URL) {
  fail("Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and NEXT_PUBLIC_APP_URL first.");
}
if (!NEXT_PUBLIC_APP_URL.startsWith("https://")) {
  fail("NEXT_PUBLIC_APP_URL must be the public https:// address of the deployed site.");
}

async function call(method, params = {}) {
  let body;
  try {
    const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    body = await response.json();
  } catch {
    // The request URL contains the token, so the raw error is not printed.
    fail(`${method}: could not reach Telegram.`);
  }
  if (!body.ok) fail(`${method}: ${body.description}`);
  return body.result;
}

const bot = await call("getMe");
if (!bot.can_connect_to_business) {
  fail(`@${bot.username} cannot be connected to accounts yet. Turn on Business Mode for it in @BotFather, then run this again.`);
}

const url = new URL("/api/connectors/telegram/webhook", NEXT_PUBLIC_APP_URL).href;
await call("setWebhook", {
  url,
  secret_token: TELEGRAM_WEBHOOK_SECRET,
  allowed_updates: ALLOWED_UPDATES,
});
console.log(`Webhook for @${bot.username} set to ${url}`);
console.log(`Use TELEGRAM_BOT_USERNAME=${bot.username}`);
