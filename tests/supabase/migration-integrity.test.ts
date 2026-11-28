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

describe("supabase/migrations/002_storage_and_phase5.sql", () => {
  const sql002Path = resolve(
    process.cwd(),
    "supabase/migrations/002_storage_and_phase5.sql",
  );
  const sql002 = readFileSync(sql002Path, "utf8");

  it("adds messages.metadata jsonb object column and private chat-attachments bucket", () => {
    expect(sql002).toContain("alter table public.messages");
    expect(sql002).toContain("add column if not exists metadata jsonb");
    expect(sql002).toContain("'chat-attachments'");
    expect(sql002).toContain("10485760");
    expect(sql002).toContain("false,");
  });

  it("enforces per-user folder RLS policies across SELECT, INSERT, UPDATE, and DELETE on storage.objects", () => {
    for (const policy of [
      "chat_attachments_select_own",
      "chat_attachments_insert_own",
      "chat_attachments_update_own",
      "chat_attachments_delete_own",
    ]) {
      expect(sql002).toContain(policy);
    }
    expect(sql002).toContain("bucket_id = 'chat-attachments'");
    expect(sql002).toContain(
      "(storage.foldername(name))[1] = (select auth.uid())::text",
    );
  });
});
