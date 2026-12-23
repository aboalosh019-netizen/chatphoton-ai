import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dictionaries } from "@/config/i18n";
import type { TelegramStatusDto } from "@/config/telegram";
import { resetRateLimitBucketsForTests } from "@/lib/security/rate-limit";
import type { ApiAuthResult } from "@/lib/supabase/auth-guard";
import { TELEGRAM_LINK_TTL_MS, createTelegramLink } from "@/lib/telegram/linking";
import {
  disconnectTelegram,
  getTelegramStatus,
  startTelegramLink,
  updateTelegramSettings,
} from "@/lib/telegram/settings-service";
import { handleTelegramWebhook } from "@/lib/telegram/webhook";

import {
  CONTACT_TG,
  ENV,
  FakeAdmin,
  FakeTelegram,
  OWNER_TG,
  SECRET,
  USER_A,
  USER_B,
  contact,
  owner,
} from "./fakes";

const bot = dictionaries.en.telegram.bot;
let db: FakeAdmin;
let telegram: FakeTelegram;

beforeEach(() => {
  resetRateLimitBucketsForTests();
  db = new FakeAdmin();
  telegram = new FakeTelegram();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const deliver = (update: object) =>
  handleTelegramWebhook(
    new Request("https://app.test/hook", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": SECRET },
      body: JSON.stringify({ update_id: 1, ...update }),
    }),
    { env: ENV, admin: db.client(), api: telegram, now: () => db.now },
  );

async function newCode(userId = USER_A) {
  const link = await createTelegramLink({
    admin: db.client(),
    userId,
    botUsername: "photon_test_bot",
    now: db.now,
  });
  if (!link.ok) throw new Error("link failed");
  return new URL(link.url).searchParams.get("start")!;
}

const start = (code: string, from: object = owner) =>
  deliver({
    message: { message_id: 1, from, chat: { id: OWNER_TG, type: "private" }, text: `/start ${code}` },
  });
const confirm = (code: string, from: object = owner) =>
  deliver({ callback_query: { id: "q", from, data: `link:${code}` } });
const lastText = () => telegram.sent().at(-1)!.text;

describe("linking a Telegram account", () => {
  it("stores only a hash of the code", async () => {
    const code = await newCode();
    expect(JSON.stringify(db.tables.telegram_link_codes)).not.toContain(code);
  });

  it("shows the requesting account and links only after Confirm", async () => {
    const code = await newCode();
    await start(code);
    expect(lastText()).toBe(bot.confirmPrompt.replace("{account}", "so***@example.com"));
    expect(telegram.sent()[0]!.reply_markup).toEqual({
      inline_keyboard: [[{ text: bot.confirmButton, callback_data: `link:${code}` }]],
    });
    expect(db.tables.telegram_connections).toHaveLength(0);

    await confirm(code);
    expect(lastText()).toBe(bot.linked);
    expect(db.tables.telegram_connections).toMatchObject([
      { user_id: USER_A, telegram_user_id: OWNER_TG, telegram_name: "Ali", enabled: false },
    ]);
  });

  it("keeps the callback data within Telegram's 64 bytes", async () => {
    expect(`link:${await newCode()}`.length).toBeLessThanOrEqual(64);
  });

  it("rejects used, replaced, expired and invented codes", async () => {
    const used = await newCode();
    await confirm(used);
    await confirm(used, contact);
    expect(lastText()).toBe(bot.linkExpired);

    const replaced = await newCode();
    const expiring = await newCode();
    await start(replaced);
    expect(lastText()).toBe(bot.linkExpired);
    db.now += TELEGRAM_LINK_TTL_MS + 1;
    await confirm(expiring, contact);
    expect(lastText()).toBe(bot.linkExpired);
    await start("invented");
    expect(lastText()).toBe(bot.linkExpired);
    expect(db.tables.telegram_connections).toHaveLength(1);
  });

  it("does not let another ChatPhoton account take over a linked Telegram account", async () => {
    db.link();
    await confirm(await newCode(USER_B));
    expect(lastText()).toBe(bot.alreadyLinked);
    expect(db.tables.telegram_connections).toMatchObject([{ user_id: USER_A }]);
  });

  it("starts clean when the user switches to a different Telegram account", async () => {
    db.link();
    db.addMessage("contact", 1);
    await confirm(await newCode(), contact);
    expect(db.tables.telegram_connections).toMatchObject([
      { user_id: USER_A, telegram_user_id: CONTACT_TG, enabled: false, business_connection_id: null },
    ]);
    expect(db.messages).toHaveLength(0);
  });

  it("answers in Arabic for Arabic Telegram users", async () => {
    await start("", { ...owner, language_code: "ar-SA" });
    expect(lastText()).toBe(dictionaries.ar.telegram.bot.startHint);
  });
});

describe("settings endpoints", () => {
  const deps = (userId = USER_A, env = ENV) => ({
    env,
    admin: db.client(),
    resolveAuth: async () => ({ ok: true, user: { id: userId } }) as unknown as ApiAuthResult,
  });
  const request = (method: string, body?: unknown, origin = "https://app.test") =>
    new NextRequest("https://app.test/api/connectors/telegram", {
      method,
      headers: { origin },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const status = async (userId = USER_A) =>
    (await (await getTelegramStatus(deps(userId))).json()) as TelegramStatusDto;

  it("reports the state without internal identifiers", async () => {
    expect(await status()).toMatchObject({ isPro: true, linkedName: null, botConnected: false });
    db.link();
    const linked = await status();
    expect(linked).toMatchObject({
      botUsername: "photon_test_bot",
      linkedName: "Ali",
      botConnected: true,
      canReply: true,
      settings: { enabled: true, tone: "friendly", showNotice: true },
    });
    expect(JSON.stringify(linked)).not.toMatch(new RegExp(`${OWNER_TG}|bc-1|${USER_A}`));
    expect((await status(USER_B)).linkedName).toBeNull();
  });

  it("answers 503 when the server is not configured", async () => {
    const response = await getTelegramStatus(deps(USER_A, {} as NodeJS.ProcessEnv));
    expect(response.status).toBe(503);
  });

  it("creates links for Pro users only", async () => {
    const ok = await startTelegramLink(request("POST"), deps());
    expect((await ok.json()).url).toMatch(/^https:\/\/t\.me\/photon_test_bot\?start=[\w-]{32}$/);
    expect((await startTelegramLink(request("POST"), deps(USER_B))).status).toBe(403);
  });

  it("saves valid settings for the session user", async () => {
    db.link({ enabled: false });
    const response = await updateTelegramSettings(
      request("PATCH", { enabled: true, tone: "brief", instructions: " Hi ", showNotice: false }),
      deps(),
    );
    expect((await response.json()).settings).toEqual({
      enabled: true,
      tone: "brief",
      instructions: "Hi",
      showNotice: false,
    });
  });

  it.each([{}, { enabled: "yes" }, { tone: "rude" }, { instructions: "x".repeat(2001) }, { user_id: USER_B }])(
    "rejects invalid settings %#",
    async (body) => {
      db.link();
      expect((await updateTelegramSettings(request("PATCH", body), deps())).status).toBe(400);
    },
  );

  it("requires a linked account, and Pro to enable but not to disable", async () => {
    const patch = (enabled: boolean, userId: string) =>
      updateTelegramSettings(request("PATCH", { enabled }), deps(userId));
    expect((await patch(true, USER_A)).status).toBe(409);
    db.link({ user_id: USER_B });
    expect((await patch(true, USER_B)).status).toBe(403);
    expect((await patch(false, USER_B)).status).toBe(200);
  });

  it("deletes the connection and its messages on disconnect", async () => {
    db.link();
    db.addMessage("contact", 1);
    expect((await disconnectTelegram(request("DELETE"), deps())).status).toBe(200);
    expect(db.tables.telegram_connections).toHaveLength(0);
    expect(db.messages).toHaveLength(0);
  });

  it("blocks cross-site writes", async () => {
    db.link();
    const evil = "https://evil.test";
    for (const response of [
      await startTelegramLink(request("POST", undefined, evil), deps()),
      await updateTelegramSettings(request("PATCH", { enabled: false }, evil), deps()),
      await disconnectTelegram(request("DELETE", undefined, evil), deps()),
    ]) {
      expect(response.status).toBe(403);
    }
    expect(db.tables.telegram_connections).toHaveLength(1);
  });
});
