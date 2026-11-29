-- ============================================================================
-- ChatPhoton AI — Migration 004: Distributed Rate Limiting & RPC Hardening
-- ============================================================================

-- 1. Persistent Distributed Rate-Limit Table (Zero client access via RLS)
create table if not exists public.api_rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  hit_count integer not null default 1 check (hit_count >= 1),
  expires_at timestamptz not null,
  primary key (bucket_key, window_start)
);

create index if not exists idx_api_rate_limits_expires_at
  on public.api_rate_limits (expires_at);

alter table public.api_rate_limits enable row level security;

-- 2. Atomic Fixed-Window Rate Limiter RPC (service_role / internal RPCs only)
create or replace function public.check_distributed_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_limit integer := greatest(1, coalesce(p_limit, 1));
  v_window_sec integer := greatest(1, coalesce(p_window_seconds, 60));
  v_epoch bigint := floor(extract(epoch from v_now))::bigint;
  v_window_start timestamptz := to_timestamp((v_epoch / v_window_sec) * v_window_sec);
  v_expires_at timestamptz := v_window_start + make_interval(secs => v_window_sec);
  v_count integer;
  v_retry_after integer;
begin
  if p_bucket_key is null or char_length(btrim(p_bucket_key)) = 0 then
    raise exception 'INVALID_BUCKET_KEY';
  end if;

  -- Periodic lightweight cleanup of expired buckets (~2% of calls)
  if random() < 0.02 then
    delete from public.api_rate_limits
     where expires_at < v_now;
  end if;

  insert into public.api_rate_limits (bucket_key, window_start, hit_count, expires_at)
  values (p_bucket_key, v_window_start, 1, v_expires_at)
  on conflict (bucket_key, window_start)
  do update set hit_count = public.api_rate_limits.hit_count + 1
  returning hit_count into v_count;

  if v_count > v_limit then
    v_retry_after := greatest(1, ceil(extract(epoch from (v_expires_at - v_now)))::integer);
    return jsonb_build_object(
      'allowed', false,
      'limit', v_limit,
      'remaining', 0,
      'retry_after_seconds', v_retry_after
    );
  end if;

  return jsonb_build_object(
    'allowed', true,
    'limit', v_limit,
    'remaining', greatest(0, v_limit - v_count),
    'retry_after_seconds', 0
  );
end;
$$;

revoke all on function public.check_distributed_rate_limit(text, integer, integer) from public;
grant execute on function public.check_distributed_rate_limit(text, integer, integer) to service_role;

-- 3. Harden `redeem_pro_code` with DB-level brute-force protection
--    (Blocks direct PostgREST calls that bypass Next.js API routes)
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
  v_rl_minute jsonb;
  v_rl_hour jsonb;
begin
  if p_user_id is null then
    raise exception 'INVALID_USER_ID';
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  -- Enforce unbypassable DB-level rate limits (8/min and 20/hour per user)
  v_rl_minute := public.check_distributed_rate_limit('db:redeem:1m:' || p_user_id::text, 8, 60);
  if coalesce((v_rl_minute->>'allowed')::boolean, false) is false then
    return jsonb_build_object(
      'ok', false,
      'error', 'RATE_LIMITED',
      'retry_after_seconds', coalesce((v_rl_minute->>'retry_after_seconds')::integer, 60)
    );
  end if;

  v_rl_hour := public.check_distributed_rate_limit('db:redeem:1h:' || p_user_id::text, 20, 3600);
  if coalesce((v_rl_hour->>'allowed')::boolean, false) is false then
    return jsonb_build_object(
      'ok', false,
      'error', 'RATE_LIMITED',
      'retry_after_seconds', coalesce((v_rl_hour->>'retry_after_seconds')::integer, 300)
    );
  end if;

  if char_length(v_normalized) < 6 or char_length(v_normalized) > 64 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_CODE');
  end if;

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
