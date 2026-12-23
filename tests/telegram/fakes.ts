import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import type { TelegramApi, TelegramApiResult } from "@/lib/telegram/api";

export const USER_A = "11111111-1111-4111-8111-111111111111";
export const USER_B = "22222222-2222-4222-8222-222222222222";
export const OWNER_TG = 7_000_000_001;
export const CONTACT_TG = 8_000_000_001;
export const BUSINESS_ID = "bc-1";
export const NOW = Date.parse("2026-12-23T12:00:00.000Z");
export const SECRET = "s".repeat(40);
export const ENV = {
  TELEGRAM_BOT_TOKEN: `123456:${"A".repeat(35)}`,
  TELEGRAM_BOT_USERNAME: "@photon_test_bot",
  TELEGRAM_WEBHOOK_SECRET: SECRET,
} as unknown as NodeJS.ProcessEnv;

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { code: string } | null };

/** Primary and unique keys of migration 010, plus `profiles`. */
const UNIQUE_KEYS: Record<string, readonly (readonly string[])[]> = {
  profiles: [["id"]],
  telegram_connections: [["user_id"], ["telegram_user_id"], ["business_connection_id"]],
  telegram_link_codes: [["user_id"], ["code_hash"]],
  telegram_messages: [["user_id", "chat_id", "message_id"]],
};
const DEFAULTS: Record<string, () => Row> = {
  telegram_connections: () => ({
    business_connection_id: null,
    can_reply: false,
    enabled: false,
    tone: "friendly",
    instructions: "",
    show_notice: true,
  }),
};

/** In-memory stand-in for the service-role client, enforcing unique keys. */
export class FakeAdmin {
  now = NOW;
  readonly rpcCalls: { fn: string; params: Row }[] = [];
  quotaAllowed = true;
  readonly failing = new Set<string>();
  readonly tables: Record<string, Row[]> = {
    profiles: [
      { id: USER_A, plan: "pro", pro_expires_at: null },
      { id: USER_B, plan: "free", pro_expires_at: null },
    ],
    telegram_connections: [],
    telegram_link_codes: [],
    telegram_messages: [],
  };

  readonly auth = {
    admin: {
      getUserById: async (id: string) => ({
        data: { user: { id, email: "someone@example.com" } },
      }),
    },
  };

  from(table: string) {
    return new FakeQuery(this, table);
  }

  async rpc(fn: string, params: Row): Promise<Result> {
    this.rpcCalls.push({ fn, params });
    const base = { error: null, replayed: false, already_committed: false, already_closed: false };
    if (fn === "reserve_daily_quota") {
      return {
        error: null,
        data: this.quotaAllowed
          ? {
              ...base,
              allowed: true,
              status: "reserved",
              reservation_id: "r1",
              expires_at: new Date(this.now + 120_000).toISOString(),
            }
          : { ...base, allowed: false, status: "denied", error: "QUOTA_EXCEEDED" },
      };
    }
    const status = fn === "commit_quota_reservation" ? "committed" : "released";
    return { error: null, data: { ...base, ok: true, status, reservation_id: "r1" } };
  }

  link(overrides: Row = {}) {
    this.tables.telegram_connections!.push({
      ...DEFAULTS.telegram_connections!(),
      user_id: USER_A,
      telegram_user_id: OWNER_TG,
      telegram_name: "Ali",
      business_connection_id: BUSINESS_ID,
      can_reply: true,
      enabled: true,
      ...overrides,
    });
  }

  get messages() {
    return this.tables.telegram_messages!;
  }

  addMessage(sender: string, messageId: number, minutesAgo = 0, chatId = CONTACT_TG) {
    this.messages.push({
      user_id: USER_A,
      chat_id: chatId,
      message_id: messageId,
      sender,
      content: `${sender} ${messageId}`,
      created_at: new Date(this.now - minutesAgo * 60_000).toISOString(),
    });
  }

  client() {
    return this as unknown as SupabaseClient<Database>;
  }
}

class FakeQuery implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: Row = {};
  private readonly filters: ((row: Row) => boolean)[] = [];
  private sort: { column: string; ascending: boolean } | null = null;
  private max = Infinity;
  private single = false;

  constructor(
    private readonly db: FakeAdmin,
    private readonly table: string,
  ) {}

  select() {
    return this;
  }
  insert(payload: Row) {
    return this.write("insert", payload);
  }
  update(payload: Row) {
    return this.write("update", payload);
  }
  upsert(payload: Row) {
    return this.write("upsert", payload);
  }
  delete() {
    return this.write("delete", {});
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  gte(column: string, value: string) {
    this.filters.push((row) => String(row[column]) >= value);
    return this;
  }
  lt(column: string, value: string) {
    this.filters.push((row) => String(row[column]) < value);
    return this;
  }
  order(column: string, options: { ascending: boolean }) {
    this.sort = { column, ascending: options.ascending };
    return this;
  }
  limit(count: number) {
    this.max = count;
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }
  then<A, B>(
    resolve?: ((value: Result) => A | PromiseLike<A>) | null,
    reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ) {
    return Promise.resolve(this.run()).then(resolve, reject);
  }

  private write(op: "insert" | "update" | "upsert" | "delete", payload: Row) {
    this.op = op;
    this.payload = payload;
    return this;
  }

  private conflicts(rows: Row[], candidate: Row, self?: Row) {
    return (UNIQUE_KEYS[this.table] ?? []).some((key) =>
      rows.some(
        (row) =>
          row !== self &&
          key.every((column) => candidate[column] != null && row[column] === candidate[column]),
      ),
    );
  }

  private run(): Result {
    if (this.db.failing.has(`${this.table}:${this.op}`)) {
      return { data: null, error: { code: "XX000" } };
    }
    const rows = this.db.tables[this.table]!;
    let matches = rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.op === "insert" || this.op === "upsert") {
      const row: Row = {
        ...DEFAULTS[this.table]?.(),
        created_at: new Date(this.db.now).toISOString(),
        ...this.payload,
      };
      if (this.op === "upsert") {
        const existing = rows.find((other) => other.user_id === row.user_id);
        if (existing) rows.splice(rows.indexOf(existing), 1);
      }
      if (this.conflicts(rows, row)) return { data: null, error: { code: "23505" } };
      rows.push(row);
      matches = [row];
    } else if (this.op === "update") {
      for (const row of matches) Object.assign(row, this.payload);
    } else if (this.op === "delete") {
      this.db.tables[this.table] = rows.filter((row) => !matches.includes(row));
      if (this.table === "telegram_connections") {
        const gone = new Set(matches.map((row) => row.user_id));
        this.db.tables.telegram_messages = this.db.messages.filter((m) => !gone.has(m.user_id));
      }
    }
    if (this.sort) {
      const { column, ascending } = this.sort;
      matches = [...matches].sort(
        (a, b) => (Number(a[column]) - Number(b[column])) * (ascending ? 1 : -1),
      );
    }
    const data = matches.slice(0, this.max).map((row) => ({ ...row }));
    return { data: this.single ? (data[0] ?? null) : data, error: null };
  }
}

export class FakeTelegram implements TelegramApi {
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];
  readonly results: Record<string, TelegramApiResult> = {
    sendMessage: { ok: true, result: { message_id: 900 } },
  };

  async call(method: string, params: Readonly<Record<string, unknown>>) {
    this.calls.push({ method, params: { ...params } });
    return this.results[method] ?? { ok: true as const, result: true };
  }

  sent() {
    return this.calls.filter((c) => c.method === "sendMessage").map((c) => c.params);
  }
}

export const owner = { id: OWNER_TG, is_bot: false, first_name: "Ali", language_code: "en" };
export const contact = { id: CONTACT_TG, is_bot: false, first_name: "Sara" };

export function businessMessage(overrides: Row = {}) {
  return {
    update_id: 1,
    business_message: {
      message_id: 10,
      from: contact,
      chat: { id: CONTACT_TG, type: "private" },
      date: NOW / 1000,
      text: "How much is the bag?",
      business_connection_id: BUSINESS_ID,
      ...overrides,
    },
  };
}

export function businessConnection(overrides: Row = {}) {
  return {
    id: BUSINESS_ID,
    user: owner,
    user_chat_id: OWNER_TG,
    date: NOW / 1000,
    is_enabled: true,
    rights: { can_reply: true },
    ...overrides,
  };
}
