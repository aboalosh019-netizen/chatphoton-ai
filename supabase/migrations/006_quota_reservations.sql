-- ============================================================================
-- ChatPhoton AI — Migration 006: Atomic Quota Reservations & Cross-Path Serialization
-- ============================================================================
-- Target: Supabase PostgreSQL 15+ (zero extension prerequisites; uses built-in
--         pg_catalog.sha256, pg_catalog.convert_to, pg_catalog.encode,
--         pg_catalog.hashtextextended, pg_catalog.pg_advisory_xact_lock,
--         and pg_catalog.gen_random_uuid)
--
-- Scope:
--   1. `public.quota_reservations` table with strict constraints, partial
--      indexes, Row Level Security (zero anon/authenticated policies), and
--      explicit table grants.
--   2. Immutability & monotonic state-machine triggers enforcing immutable
--      `usage_date` (`IMMUTABLE_USAGE_DATE`), immutable identity/accounting
--      fields, terminal-state immutability, and cascade-safe active-row delete
--      protection.
--   3. Consistent 4-level canonical lock order across all four quota RPCs
--      (deadlock-free with unchanged `public.redeem_pro_code` from Migration 004):
--        Level 1: pg_catalog.pg_advisory_xact_lock(
--                   pg_catalog.hashtextextended('chatphoton:quota:' || p_user_id::text, 0)
--                 )
--        Level 2: public.profiles (id = p_user_id) FOR UPDATE
--                 [consume_daily_quota, reserve_daily_quota only]
--        Level 3: public.daily_usage (user_id = p_user_id, usage_date = target_date) FOR UPDATE
--                 [consume_daily_quota, reserve_daily_quota, commit_quota_reservation]
--        Level 4: public.quota_reservations (user_id = p_user_id, multi-row locks ordered
--                 strictly by id ASC FOR UPDATE)
--   4. Four canonical SECURITY DEFINER (`SET search_path = ''`) RPCs:
--        - `public.consume_daily_quota(uuid, boolean, integer, timestamptz default null)`
--          (drops legacy 3-arg overload with RESTRICT inside this transaction;
--          preserves 3-arg PostgREST named-argument calls, exact backward-compatible
--          JSON keys including `reset_at`, plus additive `reserved`/`cycle_reserved`)
--        - `public.reserve_daily_quota(uuid, boolean, integer, text, text, integer default 120, timestamptz default null)`
--        - `public.commit_quota_reservation(uuid, text, text, timestamptz default null)`
--        - `public.release_quota_reservation(uuid, text, text, timestamptz default null)`
--   5. Deterministic `service_role`-only `p_now` clock override (`FORBIDDEN_CLOCK_OVERRIDE`
--      for non-`service_role` callers) and `NOTIFY pgrst, 'reload schema'`.
--
-- Explicit non-scope:
--   - Does NOT modify `public.daily_usage`, `public.redeem_pro_code`, or
--     `consume_pro_trial_message`.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Quota Reservations Table (`public.quota_reservations`)
-- ----------------------------------------------------------------------------

create table if not exists public.quota_reservations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null
    check (
      pg_catalog.char_length(idempotency_key) between 16 and 128
      and idempotency_key = pg_catalog.btrim(idempotency_key)
      and idempotency_key ~ '^[A-Za-z0-9._:-]+$'
    ),
  attempt_token_hash text not null
    check (attempt_token_hash ~ '^[0-9a-f]{64}$'),
  is_pro_model boolean not null,
  usage_date date not null,
  status text not null default 'reserved'
    check (status in ('reserved', 'committed', 'released', 'expired')),
  reserved_at timestamptz not null default now(),
  expires_at timestamptz not null,
  committed_at timestamptz,
  released_at timestamptz,
  expired_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint uq_quota_reservations_user_idempotency unique (user_id, idempotency_key),
  constraint chk_quota_reservations_expires_after_reserved check (expires_at > reserved_at),
  constraint chk_quota_reservations_status_timestamps check (
    (status = 'reserved'  and committed_at is null     and released_at is null     and expired_at is null) or
    (status = 'committed' and committed_at is not null and released_at is null     and expired_at is null) or
    (status = 'released'  and released_at  is not null and committed_at is null    and expired_at is null) or
    (status = 'expired'   and expired_at   is not null and committed_at is null    and released_at is null)
  )
);

-- Hot path: active reservation counts per user/bucket/UTC date window
create index if not exists idx_quota_reservations_active_user_bucket_date
  on public.quota_reservations (user_id, is_pro_model, usage_date, expires_at)
  where status = 'reserved';

-- Hot path: per-user lazy expiry ordered deterministically by id
create index if not exists idx_quota_reservations_active_user_expires
  on public.quota_reservations (user_id, expires_at, id)
  where status = 'reserved';

-- Optional future background sweeper index (must use ORDER BY user_id, id FOR UPDATE SKIP LOCKED)
create index if not exists idx_quota_reservations_active_expires
  on public.quota_reservations (expires_at)
  where status = 'reserved';

alter table public.quota_reservations enable row level security;

-- Zero RLS policies for `anon` or `authenticated` AND explicit privilege revocation:
-- reservation rows and `attempt_token_hash` are never directly accessible via PostgREST.
revoke all on table public.quota_reservations from public, anon, authenticated;
grant select, insert, update, delete on table public.quota_reservations to service_role;

-- ----------------------------------------------------------------------------
-- 2. Immutability & State-Machine Integrity Triggers
-- ----------------------------------------------------------------------------

create or replace function public.enforce_quota_reservation_invariants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Enforce immutable reservation-day pinning (`usage_date`) first with a dedicated code.
  if new.usage_date is distinct from old.usage_date then
    raise exception 'IMMUTABLE_USAGE_DATE';
  end if;

  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.idempotency_key is distinct from old.idempotency_key
     or new.attempt_token_hash is distinct from old.attempt_token_hash
     or new.is_pro_model is distinct from old.is_pro_model
     or new.reserved_at is distinct from old.reserved_at
     or new.expires_at is distinct from old.expires_at then
    raise exception 'IMMUTABLE_RESERVATION_FIELDS';
  end if;

  -- Terminal states (`committed`, `released`, `expired`) are strictly immutable.
  if old.status <> 'reserved' then
    raise exception 'TERMINAL_RESERVATION_IMMUTABLE';
  end if;

  -- Only monotonic transitions out of `reserved` are allowed.
  if new.status not in ('committed', 'released', 'expired') then
    raise exception 'INVALID_RESERVATION_STATUS_TRANSITION';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_quota_reservation_invariants() from public, anon, authenticated;

drop trigger if exists trg_quota_reservations_enforce_invariants on public.quota_reservations;
create trigger trg_quota_reservations_enforce_invariants
  before update on public.quota_reservations
  for each row
  execute function public.enforce_quota_reservation_invariants();

create or replace function public.protect_active_quota_reservation_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Prevent deleting active `reserved` rows while the parent user still exists.
  -- Allows `ON DELETE CASCADE` when deleting an `auth.users` row, and allows
  -- retention pruning of terminal (`committed`, `released`, `expired`) rows.
  if old.status = 'reserved'
     and exists (select 1 from auth.users u where u.id = old.user_id) then
    raise exception 'ACTIVE_RESERVATION_DELETE_FORBIDDEN';
  end if;

  return old;
end;
$$;

revoke all on function public.protect_active_quota_reservation_delete() from public, anon, authenticated;

drop trigger if exists trg_quota_reservations_protect_active_delete on public.quota_reservations;
create trigger trg_quota_reservations_protect_active_delete
  before delete on public.quota_reservations
  for each row
  execute function public.protect_active_quota_reservation_delete();

-- ----------------------------------------------------------------------------
-- 3. Canonical RPC 1: `public.consume_daily_quota` (Backward-Compatible Update)
-- ----------------------------------------------------------------------------
-- Safely drop the legacy 3-argument signature with RESTRICT (never CASCADE) inside
-- this migration transaction to prevent ambiguous PostgREST function overloading,
-- then recreate with trailing `p_now timestamptz default null` so existing 3-arg
-- named-argument PostgREST callers (`p_user_id`, `p_is_pro_model`, `p_limit`)
-- continue working unchanged.
--
-- Lock order: Level 1 (advisory) -> Level 2 (profiles FOR UPDATE)
--          -> Level 3 (daily_usage FOR UPDATE) -> Level 4 (quota_reservations)

drop function if exists public.consume_daily_quota(uuid, boolean, integer) restrict;

create or replace function public.consume_daily_quota(
  p_user_id uuid,
  p_is_pro_model boolean,
  p_limit integer,
  p_now timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_uid uuid := (select auth.uid());
  v_caller_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    (select auth.role())
  );
  v_now timestamptz;
  v_today date;
  v_cycle_start date;
  v_reset_at timestamptz;
  v_profile_plan text := 'free';
  v_profile_expires timestamptz := null;
  v_effective_pro boolean := false;
  v_authoritative_daily_cap integer;
  v_authoritative_cycle_cap integer;
  v_effective_limit integer;
  v_new_used integer;
  v_current_used integer := 0;
  v_cycle_used integer := 0;
  v_reserved_today integer := 0;
  v_cycle_reserved integer := 0;
begin
  if p_user_id is null then
    raise exception 'INVALID_USER_ID';
  end if;

  if p_is_pro_model is null then
    raise exception 'INVALID_MODEL_BUCKET';
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  if p_now is not null and v_caller_role is distinct from 'service_role' then
    raise exception 'FORBIDDEN_CLOCK_OVERRIDE';
  end if;

  -- Level 1: Shared per-user transaction-scoped advisory lock
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chatphoton:quota:' || p_user_id::text, 0)
  );

  v_now := coalesce(p_now, pg_catalog.clock_timestamp());
  v_today := (v_now at time zone 'utc')::date;
  v_cycle_start := (v_today - 29);
  v_reset_at := ((v_today + 1)::timestamp at time zone 'utc');

  -- Level 2: Lock `public.profiles` FOR UPDATE to serialize lazy expiry vs `redeem_pro_code`
  select p.plan, p.pro_expires_at
    into v_profile_plan, v_profile_expires
    from public.profiles p
   where p.id = p_user_id
     for update;

  v_profile_plan := coalesce(v_profile_plan, 'free');
  v_effective_pro := (
    v_profile_plan = 'pro'
    and (v_profile_expires is null or v_profile_expires > v_now)
  );

  -- Auto-downgrade expired Pro rows lazily with explicit expiry predicate
  if v_profile_plan = 'pro'
     and v_profile_expires is not null
     and v_profile_expires <= v_now then
    perform pg_catalog.set_config('app.trusted_plan_mutation', 'on', true);
    update public.profiles
       set plan = 'free'
     where id = p_user_id
       and plan = 'pro'
       and pro_expires_at is not null
       and pro_expires_at <= v_now;
  end if;

  -- Authoritative Fair-Use Quotas (strictly separate Fast & Pro buckets)
  if v_effective_pro then
    v_authoritative_daily_cap := case when p_is_pro_model then 100 else 100 end;
    v_authoritative_cycle_cap := case when p_is_pro_model then 1500 else 2000 end;
  else
    v_authoritative_daily_cap := case when p_is_pro_model then 0 else 10 end;
    v_authoritative_cycle_cap := case when p_is_pro_model then 0 else 200 end;
  end if;

  -- Clamp non-service-role callers to authoritative plan ceilings
  if v_caller_role = 'service_role' then
    v_effective_limit := greatest(0, coalesce(p_limit, v_authoritative_daily_cap));
  else
    v_effective_limit := least(greatest(0, coalesce(p_limit, 0)), v_authoritative_daily_cap);
  end if;

  -- Level 3: Upsert & lock today's `public.daily_usage` row FOR UPDATE
  insert into public.daily_usage (
    user_id,
    usage_date,
    messages_used,
    pro_model_messages_used,
    updated_at
  )
  values (p_user_id, v_today, 0, 0, v_now)
  on conflict (user_id, usage_date) do nothing;

  if p_is_pro_model then
    select d.pro_model_messages_used
      into v_current_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date = v_today
       for update;

    select coalesce(sum(d.pro_model_messages_used), 0)::integer
      into v_cycle_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date >= v_cycle_start
       and d.usage_date <= v_today;
  else
    select d.messages_used
      into v_current_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date = v_today
       for update;

    select coalesce(sum(d.messages_used), 0)::integer
      into v_cycle_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date >= v_cycle_start
       and d.usage_date <= v_today;
  end if;

  v_current_used := coalesce(v_current_used, 0);
  v_cycle_used := coalesce(v_cycle_used, 0);

  -- Level 4: Lazily expire overdue reservations for this user in deterministic `id ASC` order
  update public.quota_reservations qr
     set status = 'expired',
         expired_at = v_now,
         updated_at = v_now
    from (
      select r.id
        from public.quota_reservations r
       where r.user_id = p_user_id
         and r.status = 'reserved'
         and r.expires_at <= v_now
       order by r.id asc
         for update
    ) expired_rows
   where qr.id = expired_rows.id;

  -- Count active unexpired reservations in target bucket (today + rolling 30-day window)
  select
    coalesce(count(*) filter (where r.usage_date = v_today), 0)::integer,
    coalesce(count(*), 0)::integer
    into v_reserved_today, v_cycle_reserved
    from public.quota_reservations r
   where r.user_id = p_user_id
     and r.is_pro_model = p_is_pro_model
     and r.status = 'reserved'
     and r.expires_at > v_now
     and r.usage_date >= v_cycle_start
     and r.usage_date <= v_today;

  -- 1) Daily bucket cap check (committed + active today reservations)
  if v_effective_limit <= 0 or (v_current_used + v_reserved_today) >= v_effective_limit then
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'used', v_current_used,
      'reserved', v_reserved_today,
      'remaining', 0,
      'limit', v_effective_limit,
      'cap_period', 'daily',
      'cycle_used', v_cycle_used,
      'cycle_reserved', v_cycle_reserved,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_today::text,
      'reset_at', v_reset_at
    );
  end if;

  -- 2) Rolling 30-day cycle bucket cap check (committed + active 30d reservations)
  if v_authoritative_cycle_cap <= 0 or (v_cycle_used + v_cycle_reserved) >= v_authoritative_cycle_cap then
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'used', v_current_used,
      'reserved', v_reserved_today,
      'remaining', 0,
      'limit', v_effective_limit,
      'cap_period', 'cycle_30d',
      'cycle_used', v_cycle_used,
      'cycle_reserved', v_cycle_reserved,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_today::text,
      'reset_at', v_reset_at
    );
  end if;

  -- Increment already-locked `public.daily_usage` row
  if p_is_pro_model then
    update public.daily_usage
       set pro_model_messages_used = pro_model_messages_used + 1,
           updated_at = v_now
     where user_id = p_user_id
       and usage_date = v_today
       and (pro_model_messages_used + v_reserved_today) < v_effective_limit
    returning pro_model_messages_used into v_new_used;
  else
    update public.daily_usage
       set messages_used = messages_used + 1,
           updated_at = v_now
     where user_id = p_user_id
       and usage_date = v_today
       and (messages_used + v_reserved_today) < v_effective_limit
    returning messages_used into v_new_used;
  end if;

  if v_new_used is not null then
    return pg_catalog.jsonb_build_object(
      'allowed', true,
      'used', v_new_used,
      'reserved', v_reserved_today,
      'remaining', least(
        greatest(0, v_effective_limit - (v_new_used + v_reserved_today)),
        greatest(0, v_authoritative_cycle_cap - (v_cycle_used + 1 + v_cycle_reserved))
      ),
      'limit', v_effective_limit,
      'cap_period', 'daily',
      'cycle_used', v_cycle_used + 1,
      'cycle_reserved', v_cycle_reserved,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_today::text,
      'reset_at', v_reset_at
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'allowed', false,
    'used', v_current_used,
    'reserved', v_reserved_today,
    'remaining', 0,
    'limit', v_effective_limit,
    'cap_period', 'daily',
    'cycle_used', v_cycle_used,
    'cycle_reserved', v_cycle_reserved,
    'cycle_limit', v_authoritative_cycle_cap,
    'usage_date', v_today::text,
    'reset_at', v_reset_at
  );
end;
$$;

revoke all on function public.consume_daily_quota(uuid, boolean, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_daily_quota(uuid, boolean, integer, timestamptz) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Canonical RPC 2: `public.reserve_daily_quota`
-- ----------------------------------------------------------------------------
-- Lock order: Level 1 (advisory) -> Level 2 (profiles FOR UPDATE)
--          -> Level 3 (daily_usage FOR UPDATE) -> Level 4 (quota_reservations)

create or replace function public.reserve_daily_quota(
  p_user_id uuid,
  p_is_pro_model boolean,
  p_limit integer,
  p_idempotency_key text,
  p_attempt_token text,
  p_ttl_seconds integer default 120,
  p_now timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_uid uuid := (select auth.uid());
  v_caller_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    (select auth.role())
  );
  v_token_hash text;
  v_ttl_sec integer := least(greatest(coalesce(p_ttl_seconds, 120), 15), 600);
  v_now timestamptz;
  v_today date;
  v_cycle_start date;
  v_reset_at timestamptz;
  v_expires_at timestamptz;
  v_profile_plan text := 'free';
  v_profile_expires timestamptz := null;
  v_effective_pro boolean := false;
  v_authoritative_daily_cap integer;
  v_authoritative_cycle_cap integer;
  v_effective_limit integer;
  v_current_used integer := 0;
  v_cycle_used integer := 0;
  v_reserved_today integer := 0;
  v_cycle_reserved integer := 0;
  v_remaining_now integer := 0;
  v_cap_period_now text := 'daily';
  v_existing public.quota_reservations%rowtype;
  v_reservation_id uuid;
begin
  if p_user_id is null then
    raise exception 'INVALID_USER_ID';
  end if;

  if p_is_pro_model is null then
    raise exception 'INVALID_MODEL_BUCKET';
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  if p_now is not null and v_caller_role is distinct from 'service_role' then
    raise exception 'FORBIDDEN_CLOCK_OVERRIDE';
  end if;

  if p_idempotency_key is null
     or p_idempotency_key <> pg_catalog.btrim(p_idempotency_key)
     or pg_catalog.char_length(p_idempotency_key) < 16
     or pg_catalog.char_length(p_idempotency_key) > 128
     or p_idempotency_key !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'INVALID_IDEMPOTENCY_KEY';
  end if;

  if p_attempt_token is null
     or p_attempt_token <> pg_catalog.btrim(p_attempt_token)
     or pg_catalog.char_length(p_attempt_token) < 32
     or pg_catalog.char_length(p_attempt_token) > 128 then
    raise exception 'INVALID_ATTEMPT_TOKEN';
  end if;

  v_token_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(p_attempt_token, 'UTF8')),
    'hex'
  );

  -- Level 1: Shared per-user transaction-scoped advisory lock
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chatphoton:quota:' || p_user_id::text, 0)
  );

  v_now := coalesce(p_now, pg_catalog.clock_timestamp());
  v_today := (v_now at time zone 'utc')::date;
  v_cycle_start := (v_today - 29);
  v_reset_at := ((v_today + 1)::timestamp at time zone 'utc');
  v_expires_at := v_now + pg_catalog.make_interval(secs => v_ttl_sec);

  -- Level 2: Lock `public.profiles` FOR UPDATE to serialize lazy expiry vs `redeem_pro_code`
  select p.plan, p.pro_expires_at
    into v_profile_plan, v_profile_expires
    from public.profiles p
   where p.id = p_user_id
     for update;

  v_profile_plan := coalesce(v_profile_plan, 'free');
  v_effective_pro := (
    v_profile_plan = 'pro'
    and (v_profile_expires is null or v_profile_expires > v_now)
  );

  if v_profile_plan = 'pro'
     and v_profile_expires is not null
     and v_profile_expires <= v_now then
    perform pg_catalog.set_config('app.trusted_plan_mutation', 'on', true);
    update public.profiles
       set plan = 'free'
     where id = p_user_id
       and plan = 'pro'
       and pro_expires_at is not null
       and pro_expires_at <= v_now;
  end if;

  -- Authoritative Fair-Use Quotas (strictly separate Fast & Pro buckets)
  if v_effective_pro then
    v_authoritative_daily_cap := case when p_is_pro_model then 100 else 100 end;
    v_authoritative_cycle_cap := case when p_is_pro_model then 1500 else 2000 end;
  else
    v_authoritative_daily_cap := case when p_is_pro_model then 0 else 10 end;
    v_authoritative_cycle_cap := case when p_is_pro_model then 0 else 200 end;
  end if;

  if v_caller_role = 'service_role' then
    v_effective_limit := greatest(0, coalesce(p_limit, v_authoritative_daily_cap));
  else
    v_effective_limit := least(greatest(0, coalesce(p_limit, 0)), v_authoritative_daily_cap);
  end if;

  -- Level 3: Upsert & lock today's `public.daily_usage` row FOR UPDATE
  insert into public.daily_usage (
    user_id,
    usage_date,
    messages_used,
    pro_model_messages_used,
    updated_at
  )
  values (p_user_id, v_today, 0, 0, v_now)
  on conflict (user_id, usage_date) do nothing;

  if p_is_pro_model then
    select d.pro_model_messages_used
      into v_current_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date = v_today
       for update;

    select coalesce(sum(d.pro_model_messages_used), 0)::integer
      into v_cycle_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date >= v_cycle_start
       and d.usage_date <= v_today;
  else
    select d.messages_used
      into v_current_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date = v_today
       for update;

    select coalesce(sum(d.messages_used), 0)::integer
      into v_cycle_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date >= v_cycle_start
       and d.usage_date <= v_today;
  end if;

  v_current_used := coalesce(v_current_used, 0);
  v_cycle_used := coalesce(v_cycle_used, 0);

  -- Level 4: Lazily expire overdue reservations for this user in deterministic `id ASC` order
  update public.quota_reservations qr
     set status = 'expired',
         expired_at = v_now,
         updated_at = v_now
    from (
      select r.id
        from public.quota_reservations r
       where r.user_id = p_user_id
         and r.status = 'reserved'
         and r.expires_at <= v_now
       order by r.id asc
         for update
    ) expired_rows
   where qr.id = expired_rows.id;

  -- Count active unexpired reservations in target bucket (today + rolling 30-day window)
  select
    coalesce(count(*) filter (where r.usage_date = v_today), 0)::integer,
    coalesce(count(*), 0)::integer
    into v_reserved_today, v_cycle_reserved
    from public.quota_reservations r
   where r.user_id = p_user_id
     and r.is_pro_model = p_is_pro_model
     and r.status = 'reserved'
     and r.expires_at > v_now
     and r.usage_date >= v_cycle_start
     and r.usage_date <= v_today;

  v_remaining_now := least(
    greatest(0, v_effective_limit - (v_current_used + v_reserved_today)),
    greatest(0, v_authoritative_cycle_cap - (v_cycle_used + v_cycle_reserved))
  );
  v_cap_period_now := case
    when v_effective_limit <= 0 or (v_current_used + v_reserved_today) >= v_effective_limit then 'daily'
    when v_authoritative_cycle_cap <= 0 or (v_cycle_used + v_cycle_reserved) >= v_authoritative_cycle_cap then 'cycle_30d'
    else 'daily'
  end;

  -- Check existing reservation for `(p_user_id, p_idempotency_key)` before cap checks
  -- so legitimate idempotent retries recover even when the user is at 100% capacity.
  select *
    into v_existing
    from public.quota_reservations r
   where r.user_id = p_user_id
     and r.idempotency_key = p_idempotency_key
     for update;

  if found then
    -- 1) Attempt ownership check first (never reveal reservation_id, bucket, or status on mismatch)
    if v_existing.attempt_token_hash is distinct from v_token_hash then
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'status', 'denied',
        'replayed', true,
        'error', 'ATTEMPT_TOKEN_MISMATCH',
        'reservation_id', null,
        'idempotency_key', p_idempotency_key,
        'expires_at', null,
        'used', v_current_used,
        'reserved', v_reserved_today,
        'remaining', v_remaining_now,
        'limit', v_effective_limit,
        'cap_period', v_cap_period_now,
        'cycle_used', v_cycle_used,
        'cycle_reserved', v_cycle_reserved,
        'cycle_limit', v_authoritative_cycle_cap,
        'usage_date', v_today::text,
        'reset_at', v_reset_at
      );
    end if;

    -- 2) Bucket immutability check
    if v_existing.is_pro_model is distinct from p_is_pro_model then
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'status', 'denied',
        'replayed', true,
        'error', 'BUCKET_MISMATCH',
        'reservation_id', v_existing.id,
        'idempotency_key', p_idempotency_key,
        'expires_at', null,
        'used', v_current_used,
        'reserved', v_reserved_today,
        'remaining', v_remaining_now,
        'limit', v_effective_limit,
        'cap_period', v_cap_period_now,
        'cycle_used', v_cycle_used,
        'cycle_reserved', v_cycle_reserved,
        'cycle_limit', v_authoritative_cycle_cap,
        'usage_date', v_existing.usage_date::text,
        'reset_at', ((v_existing.usage_date + 1)::timestamp at time zone 'utc')
      );
    end if;

    -- 3) Active unexpired reservation replay (idempotent recovery, zero double-counting)
    if v_existing.status = 'reserved' and v_existing.expires_at > v_now then
      return pg_catalog.jsonb_build_object(
        'allowed', true,
        'status', 'reserved',
        'replayed', true,
        'error', null,
        'reservation_id', v_existing.id,
        'idempotency_key', p_idempotency_key,
        'expires_at', v_existing.expires_at,
        'used', v_current_used,
        'reserved', v_reserved_today,
        'remaining', v_remaining_now,
        'limit', v_effective_limit,
        'cap_period', 'daily',
        'cycle_used', v_cycle_used,
        'cycle_reserved', v_cycle_reserved,
        'cycle_limit', v_authoritative_cycle_cap,
        'usage_date', v_existing.usage_date::text,
        'reset_at', ((v_existing.usage_date + 1)::timestamp at time zone 'utc')
      );
    end if;

    -- 4) Terminal `committed` replay (must never allow a second unbilled upstream call)
    if v_existing.status = 'committed' then
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'status', 'committed',
        'replayed', true,
        'error', 'ALREADY_COMMITTED',
        'reservation_id', v_existing.id,
        'idempotency_key', p_idempotency_key,
        'expires_at', null,
        'used', v_current_used,
        'reserved', v_reserved_today,
        'remaining', v_remaining_now,
        'limit', v_effective_limit,
        'cap_period', v_cap_period_now,
        'cycle_used', v_cycle_used,
        'cycle_reserved', v_cycle_reserved,
        'cycle_limit', v_authoritative_cycle_cap,
        'usage_date', v_existing.usage_date::text,
        'reset_at', ((v_existing.usage_date + 1)::timestamp at time zone 'utc')
      );
    end if;

    -- 5) Terminal `released` or `expired` replay (explicit user Retry must rotate key/token)
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'status', v_existing.status,
      'replayed', true,
      'error', 'RESERVATION_CLOSED',
      'reservation_id', v_existing.id,
      'idempotency_key', p_idempotency_key,
      'expires_at', null,
      'used', v_current_used,
      'reserved', v_reserved_today,
      'remaining', v_remaining_now,
      'limit', v_effective_limit,
      'cap_period', v_cap_period_now,
      'cycle_used', v_cycle_used,
      'cycle_reserved', v_cycle_reserved,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_existing.usage_date::text,
      'reset_at', ((v_existing.usage_date + 1)::timestamp at time zone 'utc')
    );
  end if;

  -- New reservation: 1) Daily bucket cap check
  if v_effective_limit <= 0 or (v_current_used + v_reserved_today) >= v_effective_limit then
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'status', 'denied',
      'replayed', false,
      'error', 'QUOTA_EXCEEDED',
      'reservation_id', null,
      'idempotency_key', p_idempotency_key,
      'expires_at', null,
      'used', v_current_used,
      'reserved', v_reserved_today,
      'remaining', 0,
      'limit', v_effective_limit,
      'cap_period', 'daily',
      'cycle_used', v_cycle_used,
      'cycle_reserved', v_cycle_reserved,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_today::text,
      'reset_at', v_reset_at
    );
  end if;

  -- New reservation: 2) Rolling 30-day cycle bucket cap check
  if v_authoritative_cycle_cap <= 0 or (v_cycle_used + v_cycle_reserved) >= v_authoritative_cycle_cap then
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'status', 'denied',
      'replayed', false,
      'error', 'QUOTA_EXCEEDED',
      'reservation_id', null,
      'idempotency_key', p_idempotency_key,
      'expires_at', null,
      'used', v_current_used,
      'reserved', v_reserved_today,
      'remaining', 0,
      'limit', v_effective_limit,
      'cap_period', 'cycle_30d',
      'cycle_used', v_cycle_used,
      'cycle_reserved', v_cycle_reserved,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_today::text,
      'reset_at', v_reset_at
    );
  end if;

  insert into public.quota_reservations (
    user_id,
    idempotency_key,
    attempt_token_hash,
    is_pro_model,
    usage_date,
    status,
    reserved_at,
    expires_at,
    updated_at
  )
  values (
    p_user_id,
    p_idempotency_key,
    v_token_hash,
    p_is_pro_model,
    v_today,
    'reserved',
    v_now,
    v_expires_at,
    v_now
  )
  returning id into v_reservation_id;

  return pg_catalog.jsonb_build_object(
    'allowed', true,
    'status', 'reserved',
    'replayed', false,
    'error', null,
    'reservation_id', v_reservation_id,
    'idempotency_key', p_idempotency_key,
    'expires_at', v_expires_at,
    'used', v_current_used,
    'reserved', v_reserved_today + 1,
    'remaining', least(
      greatest(0, v_effective_limit - (v_current_used + v_reserved_today + 1)),
      greatest(0, v_authoritative_cycle_cap - (v_cycle_used + v_cycle_reserved + 1))
    ),
    'limit', v_effective_limit,
    'cap_period', 'daily',
    'cycle_used', v_cycle_used,
    'cycle_reserved', v_cycle_reserved + 1,
    'cycle_limit', v_authoritative_cycle_cap,
    'usage_date', v_today::text,
    'reset_at', v_reset_at
  );
end;
$$;

revoke all on function public.reserve_daily_quota(uuid, boolean, integer, text, text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.reserve_daily_quota(uuid, boolean, integer, text, text, integer, timestamptz) to service_role;

-- ----------------------------------------------------------------------------
-- 5. Canonical RPC 3: `public.commit_quota_reservation`
-- ----------------------------------------------------------------------------
-- Lock order: Level 1 (advisory) -> unlocked read of reservation metadata
--          -> [active unexpired only] Level 3 (daily_usage for immutable usage_date FOR UPDATE)
--          -> Level 4 (quota_reservations FOR UPDATE, re-verify, set committed)
--          -> increment already-locked daily_usage.
-- Never locks Level 2 (`public.profiles`).

create or replace function public.commit_quota_reservation(
  p_user_id uuid,
  p_idempotency_key text,
  p_attempt_token text,
  p_now timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_uid uuid := (select auth.uid());
  v_caller_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    (select auth.role())
  );
  v_token_hash text;
  v_now timestamptz;
  v_res public.quota_reservations%rowtype;
  v_used integer := null;
begin
  if p_user_id is null then
    raise exception 'INVALID_USER_ID';
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  if p_now is not null and v_caller_role is distinct from 'service_role' then
    raise exception 'FORBIDDEN_CLOCK_OVERRIDE';
  end if;

  if p_idempotency_key is null
     or p_idempotency_key <> pg_catalog.btrim(p_idempotency_key)
     or pg_catalog.char_length(p_idempotency_key) < 16
     or pg_catalog.char_length(p_idempotency_key) > 128
     or p_idempotency_key !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'INVALID_IDEMPOTENCY_KEY';
  end if;

  if p_attempt_token is null
     or p_attempt_token <> pg_catalog.btrim(p_attempt_token)
     or pg_catalog.char_length(p_attempt_token) < 32
     or pg_catalog.char_length(p_attempt_token) > 128 then
    raise exception 'INVALID_ATTEMPT_TOKEN';
  end if;

  v_token_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(p_attempt_token, 'UTF8')),
    'hex'
  );

  -- Level 1: Shared per-user transaction-scoped advisory lock
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chatphoton:quota:' || p_user_id::text, 0)
  );

  v_now := coalesce(p_now, pg_catalog.clock_timestamp());

  -- Unlocked lookup under Level 1 serialization to determine immutable `usage_date`
  -- without locking Level 4 (`quota_reservations`) before Level 3 (`daily_usage`).
  select *
    into v_res
    from public.quota_reservations r
   where r.user_id = p_user_id
     and r.idempotency_key = p_idempotency_key;

  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', 'not_found',
      'already_committed', false,
      'error', 'NOT_FOUND',
      'reservation_id', null,
      'idempotency_key', p_idempotency_key,
      'usage_date', null,
      'used', null,
      'committed_at', null
    );
  end if;

  -- Verify attempt ownership before revealing any reservation state
  if v_res.attempt_token_hash is distinct from v_token_hash then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', 'token_mismatch',
      'already_committed', false,
      'error', 'ATTEMPT_TOKEN_MISMATCH',
      'reservation_id', null,
      'idempotency_key', p_idempotency_key,
      'usage_date', null,
      'used', null,
      'committed_at', null
    );
  end if;

  -- Idempotent commit replay: never increments `daily_usage` a second time
  if v_res.status = 'committed' then
    select case when v_res.is_pro_model then d.pro_model_messages_used else d.messages_used end
      into v_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date = v_res.usage_date;

    return pg_catalog.jsonb_build_object(
      'ok', true,
      'status', 'committed',
      'already_committed', true,
      'error', null,
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'used', coalesce(v_used, 0),
      'committed_at', v_res.committed_at
    );
  end if;

  if v_res.status = 'released' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', 'released',
      'already_committed', false,
      'error', 'RESERVATION_RELEASED',
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'used', null,
      'committed_at', null
    );
  end if;

  if v_res.status = 'expired' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', 'expired',
      'already_committed', false,
      'error', 'RESERVATION_EXPIRED',
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'used', null,
      'committed_at', null
    );
  end if;

  -- Overdue `reserved` row: skip Level 3 (`daily_usage`) and lazily expire at Level 4
  if v_res.expires_at <= v_now then
    select *
      into v_res
      from public.quota_reservations r
     where r.id = v_res.id
       for update;

    if v_res.status = 'reserved' then
      update public.quota_reservations
         set status = 'expired',
             expired_at = v_now,
             updated_at = v_now
       where id = v_res.id;
    end if;

    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', 'expired',
      'already_committed', false,
      'error', 'RESERVATION_EXPIRED',
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'used', null,
      'committed_at', null
    );
  end if;

  -- Level 3: Upsert & lock `public.daily_usage` on the reservation's immutable `usage_date`
  insert into public.daily_usage (
    user_id,
    usage_date,
    messages_used,
    pro_model_messages_used,
    updated_at
  )
  values (p_user_id, v_res.usage_date, 0, 0, v_now)
  on conflict (user_id, usage_date) do nothing;

  perform 1
     from public.daily_usage d
    where d.user_id = p_user_id
      and d.usage_date = v_res.usage_date
      for update;

  -- Level 4: Lock reservation row FOR UPDATE, re-verify active unexpired state, transition to `committed`
  select *
    into v_res
    from public.quota_reservations r
   where r.id = v_res.id
     for update;

  if v_res.status = 'committed' then
    select case when v_res.is_pro_model then d.pro_model_messages_used else d.messages_used end
      into v_used
      from public.daily_usage d
     where d.user_id = p_user_id
       and d.usage_date = v_res.usage_date;

    return pg_catalog.jsonb_build_object(
      'ok', true,
      'status', 'committed',
      'already_committed', true,
      'error', null,
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'used', coalesce(v_used, 0),
      'committed_at', v_res.committed_at
    );
  end if;

  if v_res.status <> 'reserved' or v_res.expires_at <= v_now then
    if v_res.status = 'reserved' then
      update public.quota_reservations
         set status = 'expired',
             expired_at = v_now,
             updated_at = v_now
       where id = v_res.id;
    end if;

    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', case when v_res.status = 'reserved' then 'expired' else v_res.status end,
      'already_committed', false,
      'error', case
        when v_res.status = 'released' then 'RESERVATION_RELEASED'
        else 'RESERVATION_EXPIRED'
      end,
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'used', null,
      'committed_at', null
    );
  end if;

  update public.quota_reservations
     set status = 'committed',
         committed_at = v_now,
         updated_at = v_now
   where id = v_res.id;

  -- Increment already-locked `public.daily_usage` row on immutable `v_res.usage_date`
  -- (net delta to `daily_usage + active_reserved` is 0, including across UTC midnight)
  if v_res.is_pro_model then
    update public.daily_usage
       set pro_model_messages_used = pro_model_messages_used + 1,
           updated_at = v_now
     where user_id = p_user_id
       and usage_date = v_res.usage_date
    returning pro_model_messages_used into v_used;
  else
    update public.daily_usage
       set messages_used = messages_used + 1,
           updated_at = v_now
     where user_id = p_user_id
       and usage_date = v_res.usage_date
    returning messages_used into v_used;
  end if;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'status', 'committed',
    'already_committed', false,
    'error', null,
    'reservation_id', v_res.id,
    'idempotency_key', p_idempotency_key,
    'usage_date', v_res.usage_date::text,
    'used', v_used,
    'committed_at', v_now
  );
end;
$$;

revoke all on function public.commit_quota_reservation(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.commit_quota_reservation(uuid, text, text, timestamptz) to service_role;

-- ----------------------------------------------------------------------------
-- 6. Canonical RPC 4: `public.release_quota_reservation`
-- ----------------------------------------------------------------------------
-- Lock order: Level 1 (advisory) -> Level 4 (quota_reservations FOR UPDATE).
-- Never touches Levels 2 (`profiles`) or 3 (`daily_usage`).

create or replace function public.release_quota_reservation(
  p_user_id uuid,
  p_idempotency_key text,
  p_attempt_token text,
  p_now timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_uid uuid := (select auth.uid());
  v_caller_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    (select auth.role())
  );
  v_token_hash text;
  v_now timestamptz;
  v_res public.quota_reservations%rowtype;
begin
  if p_user_id is null then
    raise exception 'INVALID_USER_ID';
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  if p_now is not null and v_caller_role is distinct from 'service_role' then
    raise exception 'FORBIDDEN_CLOCK_OVERRIDE';
  end if;

  if p_idempotency_key is null
     or p_idempotency_key <> pg_catalog.btrim(p_idempotency_key)
     or pg_catalog.char_length(p_idempotency_key) < 16
     or pg_catalog.char_length(p_idempotency_key) > 128
     or p_idempotency_key !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'INVALID_IDEMPOTENCY_KEY';
  end if;

  if p_attempt_token is null
     or p_attempt_token <> pg_catalog.btrim(p_attempt_token)
     or pg_catalog.char_length(p_attempt_token) < 32
     or pg_catalog.char_length(p_attempt_token) > 128 then
    raise exception 'INVALID_ATTEMPT_TOKEN';
  end if;

  v_token_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(p_attempt_token, 'UTF8')),
    'hex'
  );

  -- Level 1: Shared per-user transaction-scoped advisory lock
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chatphoton:quota:' || p_user_id::text, 0)
  );

  v_now := coalesce(p_now, pg_catalog.clock_timestamp());

  -- Level 4: Lock reservation row FOR UPDATE
  select *
    into v_res
    from public.quota_reservations r
   where r.user_id = p_user_id
     and r.idempotency_key = p_idempotency_key
     for update;

  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', 'not_found',
      'already_closed', false,
      'error', 'NOT_FOUND',
      'reservation_id', null,
      'idempotency_key', p_idempotency_key,
      'usage_date', null,
      'resolved_at', null
    );
  end if;

  -- Verify attempt ownership before revealing any reservation state
  if v_res.attempt_token_hash is distinct from v_token_hash then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', 'token_mismatch',
      'already_closed', false,
      'error', 'ATTEMPT_TOKEN_MISMATCH',
      'reservation_id', null,
      'idempotency_key', p_idempotency_key,
      'usage_date', null,
      'resolved_at', null
    );
  end if;

  -- Committed reservations are terminal and can never be released or refunded
  if v_res.status = 'committed' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'status', 'committed',
      'already_closed', true,
      'error', 'ALREADY_COMMITTED',
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'resolved_at', v_res.committed_at
    );
  end if;

  if v_res.status = 'released' then
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'status', 'released',
      'already_closed', true,
      'error', null,
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'resolved_at', v_res.released_at
    );
  end if;

  if v_res.status = 'expired' then
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'status', 'expired',
      'already_closed', true,
      'error', null,
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'resolved_at', v_res.expired_at
    );
  end if;

  -- Active `reserved` row: expire if past TTL, otherwise transition to `released`
  if v_res.expires_at <= v_now then
    update public.quota_reservations
       set status = 'expired',
           expired_at = v_now,
           updated_at = v_now
     where id = v_res.id;

    return pg_catalog.jsonb_build_object(
      'ok', true,
      'status', 'expired',
      'already_closed', false,
      'error', null,
      'reservation_id', v_res.id,
      'idempotency_key', p_idempotency_key,
      'usage_date', v_res.usage_date::text,
      'resolved_at', v_now
    );
  end if;

  update public.quota_reservations
     set status = 'released',
         released_at = v_now,
         updated_at = v_now
   where id = v_res.id;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'status', 'released',
    'already_closed', false,
    'error', null,
    'reservation_id', v_res.id,
    'idempotency_key', p_idempotency_key,
    'usage_date', v_res.usage_date::text,
    'resolved_at', v_now
  );
end;
$$;

revoke all on function public.release_quota_reservation(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.release_quota_reservation(uuid, text, text, timestamptz) to service_role;

-- ----------------------------------------------------------------------------
-- 7. Reload PostgREST Schema Cache on Commit
-- ----------------------------------------------------------------------------

notify pgrst, 'reload schema';

commit;
