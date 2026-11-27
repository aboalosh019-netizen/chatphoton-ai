import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

describe("supabase/migrations/001_initial_schema.sql", () => {
  const sqlPath = resolve(
    process.cwd(),
    "supabase/migrations/001_initial_schema.sql",
  );
  const sql = readFileSync(sqlPath, "utf8");

  it("creates all four required tables with ON DELETE CASCADE foreign keys", () => {
    for (const table of [
      "public.profiles",
      "public.conversations",
      "public.messages",
      "public.user_preferences",
    ]) {
      expect(sql).toContain(`create table if not exists ${table}`);
    }
    expect(sql.match(/on delete cascade/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      5,
    );
  });

  it("enables strict Row Level Security on every table", () => {
    for (const table of [
      "public.profiles",
      "public.conversations",
      "public.messages",
      "public.user_preferences",
    ]) {
      expect(sql).toContain(`alter table ${table} enable row level security;`);
    }
    expect(sql).toContain("(select auth.uid()) = id");
    expect(sql).toContain("(select auth.uid()) = user_id");
  });

  it("defines required indexes and hardened SECURITY DEFINER signup trigger", () => {
    expect(sql).toContain("idx_conversations_user_pinned_updated");
    expect(sql).toContain("idx_messages_conversation_created");
    expect(sql).toContain("idx_messages_user_id");
    expect(sql).toContain("idx_user_preferences_user_id");
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path = ''");
    expect(sql).toContain("create trigger on_auth_user_created");
  });
});
