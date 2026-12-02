-- ============================================================================
-- ChatPhoton AI — Migration 003: Monetization Engine, Fair-Use Quotas & Redeem Codes
-- ============================================================================
-- Target: Supabase PostgreSQL 15+
-- Additions:
--   1. Extend `public.profiles` with `plan` ('free' | 'pro') and `pro_expires_at`
--      + privilege-escalation guard trigger blocking direct client self-upgrades
--   2. `public.daily_usage` keyed by `(user_id, usage_date)` UTC with read-only RLS
--   3. `public.redeem_codes` & `public.redeem_redemptions` with strict RLS
--   4. Atomic SECURITY DEFINER RPCs (`SET search_path = ''`):
--        - `public.consume_daily_quota(p_user_id, p_is_pro_model, p_limit)`
--        - `public.redeem_pro_code(p_user_id, p_code)`
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend public.profiles with subscription plan & expiration
-- ----------------------------------------------------------------------------

alter table public.profiles
  add column if not exists plan text not null default 'free'
    check (plan in ('free', 'pro')),
  add column if not exists pro_expires_at timestamptz;

create index if not exists idx_profiles_plan_expires
  on public.profiles (plan, pro_expires_at);

-- Prevent authenticated clients from directly mutating `plan` or `pro_expires_at`
-- via PostgREST (`profiles_insert_own` / `profiles_update_own`). Only server-side
-- `service_role` or hardened SECURITY DEFINER RPCs (`app.trusted_plan_mutation = 'on'`)
-- may modify subscription state.
create or replace function public.protect_profile_plan_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (select auth.role())
  );
  trusted_rpc boolean := coalesce(current_setting('app.trusted_plan_mutation', true), '') = 'on';
begin
  if not trusted_rpc and jwt_role in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.plan := 'free';
      new.pro_expires_at := null;
    elsif tg_op = 'UPDATE' then
      new.plan := old.plan;
      new.pro_expires_at := old.pro_expires_at;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_protect_plan_columns on public.profiles;
create trigger trg_profiles_protect_plan_columns
  before insert or update on public.profiles
  for each row
  execute function public.protect_profile_plan_columns();

-- ----------------------------------------------------------------------------
-- 2. Daily Fair-Use Quota Table (`public.daily_usage`)
-- ----------------------------------------------------------------------------

create table if not exists public.daily_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null default ((now() at time zone 'utc')::date),
  messages_used integer not null default 0 check (messages_used >= 0),
  pro_model_messages_used integer not null default 0 check (pro_model_messages_used >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date)
);

create index if not exists idx_daily_usage_usage_date
  on public.daily_usage (usage_date desc);

alter table public.daily_usage enable row level security;

-- Strict read-only policy for own rows; NO insert/update/delete policies for authenticated users.
drop policy if exists "daily_usage_select_own" on public.daily_usage;
create policy "daily_usage_select_own"
  on public.daily_usage
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 3. Redeem Codes & Redemptions (`public.redeem_codes`, `public.redeem_redemptions`)
-- ----------------------------------------------------------------------------

create table if not exists public.redeem_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (code = upper(btrim(code)) and char_length(code) between 6 and 64),
  duration_days integer not null check (duration_days between 1 and 3650),
  max_uses integer not null default 1 check (max_uses >= 1),
  uses_count integer not null default 0 check (uses_count >= 0 and uses_count <= max_uses),
  is_active boolean not null default true,
  expires_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 280)
);

create index if not exists idx_redeem_codes_active_created
  on public.redeem_codes (is_active, created_at desc);

create table if not exists public.redeem_redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.redeem_codes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  unique (code_id, user_id)
);

create index if not exists idx_redeem_redemptions_user_id
  on public.redeem_redemptions (user_id, redeemed_at desc);

alter table public.redeem_codes enable row level security;
alter table public.redeem_redemptions enable row level security;

-- `public.redeem_codes` intentionally exposes zero policies to `anon` or `authenticated`
-- so codes can never be enumerated from client credentials (accessible only via
-- server `service_role` or `redeem_pro_code` SECURITY DEFINER RPC).

-- Users may read only their own redemption receipts; mutations happen exclusively via RPC.
drop policy if exists "redeem_redemptions_select_own" on public.redeem_redemptions;
create policy "redeem_redemptions_select_own"
  on public.redeem_redemptions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 4. Atomic RPC: `public.consume_daily_quota`
-- ----------------------------------------------------------------------------
-- Authoritative Fair-Use Quotas (strictly separate Fast & Pro buckets):
--   - Free tier: 10 Fast msgs/day, 200 Fast msgs/rolling 30-day cycle, 0 Pro msgs
--   - Pro tier:  100 Fast + 100 Pro msgs/day, 2,000 Fast + 1,500 Pro msgs/rolling 30-day cycle

create or replace function public.consume_daily_quota(
  p_user_id uuid,
  p_is_pro_model boolean,
  p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_uid uuid := (select auth.uid());
  v_caller_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (select auth.role())
  );
  v_now timestamptz := now();
  v_today date := (v_now at time zone 'utc')::date;
  v_cycle_start date := (v_today - 29);
  v_reset_at timestamptz := ((v_today + 1)::timestamp at time zone 'utc');
  v_profile_plan text := 'free';
  v_profile_expires timestamptz := null;
  v_effective_pro boolean := false;
  v_authoritative_daily_cap integer;
  v_authoritative_cycle_cap integer;
  v_effective_limit integer;
  v_new_used integer;
  v_current_used integer := 0;
  v_cycle_used integer := 0;
begin
  if p_user_id is null then
    raise exception 'INVALID_USER_ID';
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  select p.plan, p.pro_expires_at
    into v_profile_plan, v_profile_expires
    from public.profiles p
   where p.id = p_user_id;

  v_effective_pro := (
    v_profile_plan = 'pro'
    and (v_profile_expires is null or v_profile_expires > v_now)
  );

  -- Auto-downgrade expired Pro rows lazily on quota check
  if v_profile_plan = 'pro' and v_profile_expires is not null and v_profile_expires <= v_now then
    perform set_config('app.trusted_plan_mutation', 'on', true);
    update public.profiles
       set plan = 'free'
     where id = p_user_id
       and plan = 'pro';
  end if;

  -- Strictly separate Fast vs Pro authoritative daily and rolling 30-day cycle caps
  if v_effective_pro then
    v_authoritative_daily_cap := case when p_is_pro_model then 100 else 100 end;
    v_authoritative_cycle_cap := case when p_is_pro_model then 1500 else 2000 end;
  else
    v_authoritative_daily_cap := case when p_is_pro_model then 0 else 10 end;
    v_authoritative_cycle_cap := case when p_is_pro_model then 0 else 200 end;
  end if;

  -- Clamp non-service-role callers to authoritative plan ceilings so clients
  -- can never pass an inflated `p_limit` directly via PostgREST.
  if v_caller_role = 'service_role' then
    v_effective_limit := greatest(0, coalesce(p_limit, v_authoritative_daily_cap));
  else
    v_effective_limit := least(greatest(0, coalesce(p_limit, 0)), v_authoritative_daily_cap);
  end if;

  insert into public.daily_usage (user_id, usage_date, messages_used, pro_model_messages_used, updated_at)
  values (p_user_id, v_today, 0, 0, v_now)
  on conflict (user_id, usage_date) do nothing;

  -- Lock today's usage row for this user to serialize concurrent daily + 30-day cycle checks
  if p_is_pro_model then
    select d.pro_model_messages_used
      into v_current_used
      from public.daily_usage d
     where d.user_id = p_user_id and d.usage_date = v_today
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
     where d.user_id = p_user_id and d.usage_date = v_today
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

  -- 1) Daily bucket cap check
  if v_effective_limit <= 0 or v_current_used >= v_effective_limit then
    return jsonb_build_object(
      'allowed', false,
      'used', v_current_used,
      'remaining', 0,
      'limit', v_effective_limit,
      'cap_period', 'daily',
      'cycle_used', v_cycle_used,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_today::text,
      'reset_at', v_reset_at
    );
  end if;

  -- 2) Rolling 30-day cycle bucket cap check
  if v_authoritative_cycle_cap <= 0 or v_cycle_used >= v_authoritative_cycle_cap then
    return jsonb_build_object(
      'allowed', false,
      'used', v_current_used,
      'remaining', 0,
      'limit', v_effective_limit,
      'cap_period', 'cycle_30d',
      'cycle_used', v_cycle_used,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_today::text,
      'reset_at', v_reset_at
    );
  end if;

  if p_is_pro_model then
    update public.daily_usage
       set pro_model_messages_used = pro_model_messages_used + 1,
           updated_at = v_now
     where user_id = p_user_id
       and usage_date = v_today
       and pro_model_messages_used < v_effective_limit
    returning pro_model_messages_used into v_new_used;
  else
    update public.daily_usage
       set messages_used = messages_used + 1,
           updated_at = v_now
     where user_id = p_user_id
       and usage_date = v_today
       and messages_used < v_effective_limit
    returning messages_used into v_new_used;
  end if;

  if v_new_used is not null then
    return jsonb_build_object(
      'allowed', true,
      'used', v_new_used,
      'remaining', least(
        greatest(0, v_effective_limit - v_new_used),
        greatest(0, v_authoritative_cycle_cap - (v_cycle_used + 1))
      ),
      'limit', v_effective_limit,
      'cap_period', 'daily',
      'cycle_used', v_cycle_used + 1,
      'cycle_limit', v_authoritative_cycle_cap,
      'usage_date', v_today::text,
      'reset_at', v_reset_at
    );
  end if;

  return jsonb_build_object(
    'allowed', false,
    'used', v_current_used,
    'remaining', 0,
    'limit', v_effective_limit,
    'cap_period', 'daily',
    'cycle_used', v_cycle_used,
    'cycle_limit', v_authoritative_cycle_cap,
    'usage_date', v_today::text,
    'reset_at', v_reset_at
  );
end;
$$;

revoke all on function public.consume_daily_quota(uuid, boolean, integer) from public;
grant execute on function public.consume_daily_quota(uuid, boolean, integer) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. Atomic RPC: `public.redeem_pro_code`
-- ----------------------------------------------------------------------------

create or replace function public.redeem_pro_code(
  p_user_id uuid,
  p_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_uid uuid := (select auth.uid());
  v_caller_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (select auth.role())
  );
  v_now timestamptz := now();
  v_normalized text := upper(btrim(coalesce(p_code, '')));
  v_code_row public.redeem_codes%rowtype;
  v_already_redeemed boolean := false;
  v_current_plan text := 'free';
  v_current_expires timestamptz := null;
  v_base_time timestamptz;
  v_new_expires timestamptz;
begin
  if p_user_id is null then
    raise exception 'INVALID_USER_ID';
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  if char_length(v_normalized) < 6 or char_length(v_normalized) > 64 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_CODE');
  end if;

  -- Lock target redeem code row for atomic validation + uses_count increment
  select *
    into v_code_row
    from public.redeem_codes rc
   where rc.code = v_normalized
   for update;

  if not found or not v_code_row.is_active then
    return jsonb_build_object('ok', false, 'error', 'INVALID_CODE');
  end if;

  if v_code_row.expires_at is not null and v_code_row.expires_at <= v_now then
    return jsonb_build_object('ok', false, 'error', 'EXPIRED_CODE');
  end if;

  select exists (
    select 1
      from public.redeem_redemptions rr
     where rr.code_id = v_code_row.id
       and rr.user_id = p_user_id
  ) into v_already_redeemed;

  if v_already_redeemed then
    return jsonb_build_object('ok', false, 'error', 'ALREADY_REDEEMED');
  end if;

  if v_code_row.uses_count >= v_code_row.max_uses then
    return jsonb_build_object('ok', false, 'error', 'CODE_EXHAUSTED');
  end if;

  perform set_config('app.trusted_plan_mutation', 'on', true);

  insert into public.profiles (id)
  values (p_user_id)
  on conflict (id) do nothing;

  select p.plan, p.pro_expires_at
    into v_current_plan, v_current_expires
    from public.profiles p
   where p.id = p_user_id
   for update;

  if v_current_plan = 'pro' and v_current_expires is not null and v_current_expires > v_now then
    v_base_time := v_current_expires;
  else
    v_base_time := v_now;
  end if;

  v_new_expires := v_base_time + make_interval(days => v_code_row.duration_days);

  insert into public.redeem_redemptions (code_id, user_id, redeemed_at)
  values (v_code_row.id, p_user_id, v_now);

  update public.redeem_codes
     set uses_count = uses_count + 1
   where id = v_code_row.id;

  update public.profiles
     set plan = 'pro',
         pro_expires_at = v_new_expires
   where id = p_user_id;

  return jsonb_build_object(
    'ok', true,
    'plan', 'pro',
    'duration_days', v_code_row.duration_days,
    'pro_expires_at', v_new_expires
  );
end;
$$;

revoke all on function public.redeem_pro_code(uuid, text) from public;
grant execute on function public.redeem_pro_code(uuid, text) to authenticated, service_role;
