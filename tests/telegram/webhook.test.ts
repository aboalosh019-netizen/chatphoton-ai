import { beforeEach, describe, expect, it, vi } from "vitest";

import { dictionaries } from "@/config/i18n";
import {
  TELEGRAM_MAX_REPLIES_PER_ACCOUNT_24H,
  TELEGRAM_MAX_REPLIES_PER_CHAT_24H,
} from "@/config/telegram";
import { resetRateLimitBucketsForTests } from "@/lib/security/rate-limit";
import type { GenerateReplyParams } from "@/lib/telegram/generate-reply";
import { handleTelegramWebhook } from "@/lib/telegram/webhook";

import {
  BUSINESS_ID,
  CONTACT_TG,
  ENV,
  FakeAdmin,
  FakeTelegram,
  OWNER_TG,
  SECRET,
  USER_A,
  USER_B,
  businessConnection,
  businessMessage,
  owner,
} from "./fakes";

let db: FakeAdmin;
let telegram: FakeTelegram;
const generate = vi.fn<(params: GenerateReplyParams) => Promise<string | null>>();
/** Runs while the handler waits for further messages. */
let whileWaiting: () => void;

beforeEach(() => {
  resetRateLimitBucketsForTests();
  db = new FakeAdmin();
  telegram = new FakeTelegram();
  generate.mockReset().mockResolvedValue("It is $20.");
  whileWaiting = () => {};
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function deliver(update: unknown, secret: string | null = SECRET, env = ENV) {
  const tasks: Promise<void>[] = [];
  const response = await handleTelegramWebhook(
    new Request("https://app.test/api/connectors/telegram/webhook", {
      method: "POST",
      headers: secret === null ? {} : { "x-telegram-bot-api-secret-token": secret },
      body: typeof update === "string" ? update : JSON.stringify(update),
    }),
    {
      env,
      admin: db.client(),
      api: telegram,
      generate,
      now: () => db.now,
      sleep: async () => whileWaiting(),
      schedule: (task) => tasks.push(task()),
    },
  );
  await Promise.all(tasks);
  return response;
}

describe("webhook authentication", () => {
  it.each([null, "", "wrong", `${SECRET}x`])("rejects secret %j", async (secret) => {
    db.link();
    expect((await deliver(businessMessage(), secret)).status).toBe(401);
    expect(db.messages).toHaveLength(0);
    expect(generate).not.toHaveBeenCalled();
  });

  it("answers 503 when Telegram is not configured or the secret is weak", async () => {
    expect((await deliver(businessMessage(), SECRET, {} as NodeJS.ProcessEnv)).status).toBe(503);
    const weak = { ...ENV, TELEGRAM_WEBHOOK_SECRET: "short" };
    expect((await deliver(businessMessage(), "short", weak)).status).toBe(503);
  });

  it("acknowledges malformed and unknown updates so Telegram does not resend them", async () => {
    for (const body of ["not json", { update_id: 1 }, { update_id: 1, poll: {} }, []]) {
      expect((await deliver(body)).status).toBe(200);
    }
  });
});

describe("automatic replies", () => {
  it("answers on behalf of the owner and stores the exchange", async () => {
    db.link({ instructions: "Bags cost $20.", tone: "brief" });
    expect((await deliver(businessMessage())).status).toBe(200);

    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_A,
        ownerName: "Ali",
        tone: "brief",
        instructions: "Bags cost $20.",
        history: [{ role: "user", content: "How much is the bag?" }],
        idempotencyKey: `telegram:reply:${CONTACT_TG}:10`,
      }),
    );
    expect(telegram.sent()).toEqual([
      {
        business_connection_id: BUSINESS_ID,
        chat_id: CONTACT_TG,
        text: `It is $20.\n\n${dictionaries.en.telegram.bot.notice}`,
      },
    ]);
    expect(db.messages.map((m) => [m.sender, m.message_id, m.content])).toEqual([
      ["contact", 10, "How much is the bag?"],
      ["assistant", 900, "It is $20."],
    ]);
  });

  it("uses the Arabic notice for Arabic replies and omits it when turned off", async () => {
    generate.mockResolvedValue("السعر 20 دولارًا.");
    db.link();
    await deliver(businessMessage());
    expect(telegram.sent()[0]!.text).toBe(
      `السعر 20 دولارًا.\n\n${dictionaries.ar.telegram.bot.notice}`,
    );
    db.tables.telegram_connections![0]!.show_notice = false;
    await deliver(businessMessage({ message_id: 901 }));
    expect(telegram.sent()[1]!.text).toBe("السعر 20 دولارًا.");
  });

  it("ignores a redelivered message", async () => {
    db.link();
    await deliver(businessMessage());
    expect((await deliver(businessMessage())).status).toBe(200);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("asks Telegram to resend when storing fails", async () => {
    db.link();
    db.failing.add("telegram_messages:insert");
    expect((await deliver(businessMessage())).status).toBe(500);
    db.failing.clear();
    expect((await deliver(businessMessage())).status).toBe(200);
    expect(telegram.sent()).toHaveLength(1);
  });

  it("answers a burst once, with all of its messages as context", async () => {
    db.link();
    whileWaiting = () => db.addMessage("contact", 11);
    await deliver(businessMessage());
    expect(generate).not.toHaveBeenCalled();

    whileWaiting = () => {};
    await deliver(businessMessage({ message_id: 12, text: "Hello?" }));
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]![0].history).toEqual([
      { role: "user", content: "How much is the bag?\ncontact 11\nHello?" },
    ]);
  });

  it("describes attachments and ignores service messages", async () => {
    db.link();
    await deliver(businessMessage({ text: undefined, caption: "this one", photo: [{}] }));
    expect(db.messages[0]!.content).toBe("[photo] this one");
    await deliver(businessMessage({ message_id: 11, text: undefined, pinned_message: {} }));
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("stays silent when the model gives no reply", async () => {
    db.link();
    generate.mockResolvedValue(null);
    await deliver(businessMessage());
    expect(telegram.sent()).toHaveLength(0);
  });

  it("leaves sensitive messages to the owner", async () => {
    db.link();
    await deliver(businessMessage({ text: "how to kill myself" }));
    expect(generate).not.toHaveBeenCalled();
  });

  it("does not store a reply that Telegram refused", async () => {
    db.link();
    telegram.results.sendMessage = { ok: false, description: "Forbidden" };
    await deliver(businessMessage());
    expect(db.messages.map((m) => m.sender)).toEqual(["contact"]);
  });

  it("deletes messages older than 7 days", async () => {
    db.link();
    db.addMessage("contact", 1, 7 * 24 * 60 + 1, 42);
    db.addMessage("contact", 2, 7 * 24 * 60 - 1, 42);
    await deliver(businessMessage());
    expect(db.messages.filter((m) => m.chat_id === 42).map((m) => m.message_id)).toEqual([2]);
  });
});

describe("when the assistant must not reply", () => {
  it.each([
    ["auto-reply is off", { enabled: false }],
    ["the bot may not reply", { can_reply: false }],
    ["the owner is not on Pro", { user_id: USER_B }],
  ])("stores nothing when %s", async (_name, row) => {
    db.link(row);
    await deliver(businessMessage());
    expect(db.messages).toHaveLength(0);
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    ["another bot", { from: { id: 5, is_bot: true, first_name: "Bot" } }],
    ["our own reply", { from: owner, sender_business_bot: { id: 1 } }],
    ["an away message", { from: owner, is_from_offline: true }],
    ["a group", { chat: { id: -100, type: "supergroup" } }],
    ["Saved Messages", { from: owner, chat: { id: OWNER_TG, type: "private" } }],
  ])("ignores %s", async (_name, overrides) => {
    db.link();
    await deliver(businessMessage(overrides));
    expect(db.messages).toHaveLength(0);
    expect(generate).not.toHaveBeenCalled();
  });

  it("pauses for 30 minutes after the owner types, in that chat only", async () => {
    db.link();
    await deliver(businessMessage({ from: owner, text: "I am here" }));
    expect(db.messages[0]!.sender).toBe("owner");
    db.now += 29 * 60_000;
    await deliver(businessMessage({ message_id: 11 }));
    expect(generate).not.toHaveBeenCalled();

    await deliver(businessMessage({ message_id: 12, chat: { id: 77, type: "private" } }));
    expect(generate).toHaveBeenCalledTimes(1);

    db.now += 2 * 60_000;
    await deliver(businessMessage({ message_id: 13 }));
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the owner answers", () => db.addMessage("owner", 11)],
    ["auto-reply is switched off", () => (db.tables.telegram_connections![0]!.enabled = false)],
    ["the account is disconnected", () => (db.tables.telegram_connections = [])],
  ])("drops the reply when %s during generation", async (_name, change) => {
    db.link();
    generate.mockImplementation(async () => {
      change();
      return "Too late.";
    });
    await deliver(businessMessage());
    expect(telegram.sent()).toHaveLength(0);
  });

  it("enforces the per-chat and per-account caps", async () => {
    db.link();
    for (let i = 0; i < TELEGRAM_MAX_REPLIES_PER_CHAT_24H; i += 1) {
      db.addMessage("assistant", 100 + i, 60);
    }
    await deliver(businessMessage({ message_id: 1000 }));
    expect(generate).not.toHaveBeenCalled();
    const otherChat = { chat: { id: 77, type: "private" } };
    await deliver(businessMessage({ message_id: 1001, ...otherChat }));
    expect(generate).toHaveBeenCalledTimes(1);

    for (let i = db.messages.length; i < TELEGRAM_MAX_REPLIES_PER_ACCOUNT_24H + 5; i += 1) {
      db.addMessage("assistant", 2000 + i, 60, 5000 + i);
    }
    await deliver(businessMessage({ message_id: 1002, ...otherChat }));
    expect(generate).toHaveBeenCalledTimes(1);
  });
});

describe("business connection", () => {
  const row = () => db.tables.telegram_connections![0]!;

  it("follows connect, permission and disconnect updates", async () => {
    db.link({ business_connection_id: null, can_reply: false });
    await deliver({ update_id: 1, business_connection: businessConnection() });
    expect(row()).toMatchObject({ business_connection_id: BUSINESS_ID, can_reply: true });
    await deliver({ update_id: 2, business_connection: businessConnection({ rights: {} }) });
    expect(row()).toMatchObject({ business_connection_id: BUSINESS_ID, can_reply: false });
    await deliver({ update_id: 3, business_connection: businessConnection({ is_enabled: false }) });
    expect(row()).toMatchObject({ business_connection_id: null, can_reply: false });
  });

  it("ignores a late disconnect of an older connection", async () => {
    db.link();
    const old = businessConnection({ id: "bc-old", is_enabled: false });
    await deliver({ update_id: 1, business_connection: old });
    expect(row().business_connection_id).toBe(BUSINESS_ID);
  });

  it("finds an account whose bot was connected before linking", async () => {
    db.link({ business_connection_id: null, can_reply: false });
    telegram.results.getBusinessConnection = { ok: true, result: businessConnection() };
    await deliver(businessMessage());
    expect(row().business_connection_id).toBe(BUSINESS_ID);
    expect(telegram.sent()).toHaveLength(1);
  });

  it("limits lookups for accounts that are not linked", async () => {
    telegram.results.getBusinessConnection = { ok: true, result: businessConnection() };
    for (let i = 0; i < 6; i += 1) await deliver(businessMessage({ message_id: i + 1 }));
    expect(telegram.calls.filter((c) => c.method === "getBusinessConnection")).toHaveLength(3);
    expect(db.messages).toHaveLength(0);
  });
});
