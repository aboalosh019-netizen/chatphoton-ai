# Telegram Auto-Reply

ChatPhoton Pro users can let the assistant answer their private Telegram messages. It uses Telegram's official connected-bot feature: replies are sent from the owner's account, and the owner never shares a password or login code.

## Setup (once per server)

1. In [@BotFather](https://t.me/BotFather), create a bot and turn on **Business Mode** for it (`/mybots` → bot → Bot Settings). Telegram's docs also call this Secretary Mode.
2. Apply `supabase/migrations/010_telegram_autoreply.sql` (after 001–009).
3. Set these server-only variables in the hosting environment and in `.env.local`:
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_BOT_USERNAME`
   - `TELEGRAM_WEBHOOK_SECRET` (create one with `openssl rand -hex 32`)
4. Deploy to a public HTTPS address.
5. Register the webhook. `NEXT_PUBLIC_APP_URL` must be the deployed address:

   ```sh
   node --env-file=.env.local scripts/telegram-webhook.mjs
   ```

Until all of this is in place, Settings → Telegram says that the feature is unavailable. Nothing else is affected.

## Setup (each user)

1. ChatPhoton → Settings → Telegram → **Create link** → **Open Telegram** → Start → **Confirm**.
2. Telegram → Settings → Telegram Business → Chatbots: add the bot, choose its chats and allow it to reply.
3. Back in ChatPhoton, write the instructions and turn on **Reply automatically**.

## Behavior

| Rule | Value |
| --- | --- |
| Chats | Private chats only. Telegram allows replies in chats with an incoming message in the last 24 hours. |
| Wait before replying | 4 seconds, so several quick messages get one reply |
| Pause after the owner types | 30 minutes, in that chat |
| Reply caps (rolling 24 hours) | 20 per chat, 70 per account |
| Quota | One Fast message per reply, through the existing reservation functions |
| Model | The default Fast model, without tools or connectors |
| Sensitive messages | Left for the owner, no automatic reply |
| Stored messages | Only while auto-reply is on; removed after 7 days or on disconnect |

Limits live in `src/config/telegram.ts`.

Expired messages are deleted whenever a new Telegram message is stored. To delete them on time even when no messages arrive, enable the `pg_cron` extension in Supabase and run:

```sql
select cron.schedule(
  'purge-telegram-messages', '17 3 * * *',
  $$delete from public.telegram_messages where created_at < now() - interval '7 days'$$
);
```
