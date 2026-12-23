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

describe("supabase/migrations/003_monetization_and_quotas.sql", () => {
  const sql003Path = resolve(
    process.cwd(),
    "supabase/migrations/003_monetization_and_quotas.sql",
  );
  const sql003 = readFileSync(sql003Path, "utf8");

  it("extends profiles with plan & pro_expires_at and blocks client self-upgrades", () => {
    expect(sql003).toContain("alter table public.profiles");
    expect(sql003).toContain("add column if not exists plan text");
    expect(sql003).toContain("check (plan in ('free', 'pro'))");
    expect(sql003).toContain("add column if not exists pro_expires_at timestamptz");
    expect(sql003).toContain("protect_profile_plan_columns");
  });

  it("creates daily_usage, redeem_codes, and redeem_redemptions with strict RLS", () => {
    for (const table of [
      "public.daily_usage",
      "public.redeem_codes",
      "public.redeem_redemptions",
    ]) {
      expect(sql003).toContain(`create table if not exists ${table}`);
      expect(sql003).toContain(`alter table ${table} enable row level security;`);
    }

    expect(sql003).toContain('create policy "daily_usage_select_own"');
    expect(sql003).toContain('create policy "redeem_redemptions_select_own"');
    expect(sql003).toContain("unique (code_id, user_id)");

    // Ensure no client insert/update/delete policies exist on daily_usage or redeem_codes
    expect(sql003).not.toMatch(
      /create policy[^;]*?on public\.daily_usage[^;]*?for (insert|update|delete)/i,
    );
    expect(sql003).not.toMatch(/create policy[^;]*?on public\.redeem_codes/i);
  });

  it("defines hardened atomic SECURITY DEFINER RPCs consume_daily_quota and redeem_pro_code", () => {
    expect(sql003).toContain(
      "create or replace function public.consume_daily_quota(",
    );
    expect(sql003).toContain(
      "create or replace function public.redeem_pro_code(",
    );
    expect(sql003.match(/security definer/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      3,
    );
    expect(sql003.match(/set search_path = ''/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      3,
    );
    expect(sql003).toContain("for update");
    for (const code of [
      "INVALID_CODE",
      "EXPIRED_CODE",
      "ALREADY_REDEEMED",
      "CODE_EXHAUSTED",
    ]) {
      expect(sql003).toContain(code);
    }

    // Verify exact daily (100 Fast + 100 Pro; 10 Free) & rolling 30-day cycle caps (2000 Fast + 1500 Pro; 200 Free)
    expect(sql003).toContain("case when p_is_pro_model then 100 else 100 end");
    expect(sql003).toContain("case when p_is_pro_model then 1500 else 2000 end");
    expect(sql003).toContain("case when p_is_pro_model then 0 else 10 end");
    expect(sql003).toContain("case when p_is_pro_model then 0 else 200 end");
    expect(sql003).toContain("v_today - 29");
    expect(sql003).toContain("'cycle_30d'");
  });
});

describe("supabase/migrations/005_chat_stream_concurrency_lock.sql", () => {
  const sql005Path = resolve(
    process.cwd(),
    "supabase/migrations/005_chat_stream_concurrency_lock.sql",
  );
  const sql005 = readFileSync(sql005Path, "utf8");

  it("creates public.active_chat_streams keyed by user_id with RLS and zero client policies", () => {
    expect(sql005).toContain(
      "create table if not exists public.active_chat_streams",
    );
    expect(sql005).toContain(
      "user_id uuid primary key references auth.users(id) on delete cascade",
    );
    expect(sql005).toContain(
      "alter table public.active_chat_streams enable row level security;",
    );
    expect(sql005).toContain("idx_active_chat_streams_expires_at");
    expect(sql005).not.toMatch(
      /create policy[^;]*?on public\.active_chat_streams/i,
    );
  });

  it("defines hardened atomic SECURITY DEFINER acquire, refresh, and release RPCs", () => {
    for (const fn of [
      "public.acquire_chat_stream_lock(",
      "public.refresh_chat_stream_lock(",
      "public.release_chat_stream_lock(",
    ]) {
      expect(sql005).toContain(`create or replace function ${fn}`);
    }
    expect(sql005.match(/security definer/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      3,
    );
    expect(sql005.match(/set search_path = ''/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      3,
    );
    expect(sql005).toContain("on conflict (user_id) do update");
    expect(sql005).toContain(
      "where public.active_chat_streams.expires_at <= v_now",
    );
    expect(sql005).toContain("and acs.lock_token = v_token");
    expect(sql005.match(/revoke all on function/gi)?.length ?? 0).toBe(3);
  });
});

describe("supabase/migrations/006_quota_reservations.sql", () => {
  const sql006Path = resolve(
    process.cwd(),
    "supabase/migrations/006_quota_reservations.sql",
  );
  const sql006 = readFileSync(sql006Path, "utf8");

  it("creates public.quota_reservations with strict constraints, partial indexes, RLS, and zero client policies", () => {
    expect(sql006).toContain("create table if not exists public.quota_reservations");
    expect(sql006).toContain(
      "constraint uq_quota_reservations_user_idempotency unique (user_id, idempotency_key)",
    );
    expect(sql006).toContain(
      "constraint chk_quota_reservations_expires_after_reserved",
    );
    expect(sql006).toContain(
      "constraint chk_quota_reservations_status_timestamps",
    );
    expect(sql006).toContain("idx_quota_reservations_active_user_bucket_date");
    expect(sql006).toContain("idx_quota_reservations_active_user_expires");
    expect(sql006).toContain("idx_quota_reservations_active_expires");
    expect(sql006).toContain(
      "alter table public.quota_reservations enable row level security;",
    );
    expect(sql006).toContain(
      "revoke all on table public.quota_reservations from public, anon, authenticated;",
    );
    expect(sql006).not.toMatch(
      /create policy[^;]*?on public\.quota_reservations/i,
    );
  });

  it("enforces immutability and delete-protection triggers plus all four hardened SECURITY DEFINER quota RPCs", () => {
    for (const errCode of [
      "IMMUTABLE_USAGE_DATE",
      "IMMUTABLE_RESERVATION_FIELDS",
      "TERMINAL_RESERVATION_IMMUTABLE",
      "INVALID_RESERVATION_STATUS_TRANSITION",
      "ACTIVE_RESERVATION_DELETE_FORBIDDEN",
      "FORBIDDEN_CLOCK_OVERRIDE",
      "ATTEMPT_TOKEN_MISMATCH",
      "BUCKET_MISMATCH",
      "ALREADY_COMMITTED",
      "RESERVATION_CLOSED",
      "RESERVATION_EXPIRED",
      "RESERVATION_RELEASED",
    ]) {
      expect(sql006).toContain(errCode);
    }

    expect(sql006).toContain(
      "drop function if exists public.consume_daily_quota(uuid, boolean, integer) restrict;",
    );

    for (const fn of [
      "public.consume_daily_quota(",
      "public.reserve_daily_quota(",
      "public.commit_quota_reservation(",
      "public.release_quota_reservation(",
    ]) {
      expect(sql006).toContain(`create or replace function ${fn}`);
    }

    expect(sql006.match(/security definer/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      6,
    );
    expect(sql006.match(/set search_path = ''/gi)?.length ?? 0).toBeGreaterThanOrEqual(
      6,
    );
    expect(
      sql006.match(/perform pg_catalog\.pg_advisory_xact_lock\(/g)?.length ?? 0,
    ).toBe(4);
    expect(sql006).toContain("'chatphoton:quota:'");
    expect(sql006).toContain("notify pgrst, 'reload schema';");
  });
});

describe("supabase/migrations/010_telegram_autoreply.sql", () => {
  const sql010 = readFileSync(
    resolve(process.cwd(), "supabase/migrations/010_telegram_autoreply.sql"),
    "utf8",
  );

  it("keeps every Telegram table service_role-only with RLS and no client policies", () => {
    for (const table of ["telegram_connections", "telegram_link_codes", "telegram_messages"]) {
      expect(sql010).toContain(`create table if not exists public.${table}`);
      expect(sql010).toContain(`alter table public.${table} enable row level security;`);
      expect(sql010).toContain(
        `revoke all on table public.${table} from public, anon, authenticated;`,
      );
    }
    expect(sql010).not.toMatch(/create policy/i);
    expect(sql010).not.toMatch(/grant [^;]* to [^;]*\b(?:anon|authenticated)\b/i);
  });
});
