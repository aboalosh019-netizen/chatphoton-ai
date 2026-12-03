-- ============================================================================
-- ChatPhoton AI — Migration 005: Distributed Chat Stream Concurrency Lock
-- ============================================================================
-- Enforces a strict limit of 1 active AI response stream per user at any moment
-- across multi-tab sessions, parallel scripts, and distributed serverless nodes.
--
-- Design:
--   1. `public.active_chat_streams` keyed by `user_id` (PRIMARY KEY guarantees
--      at most 1 row per user) with strict Row Level Security and zero client
--      policies so `lock_token` is never readable or mutable from PostgREST.
--   2. Atomic `SECURITY DEFINER` (`SET search_path = ''`) RPCs:
--        - `public.acquire_chat_stream_lock(p_user_id, p_lock_token, p_ttl_seconds)`
--        - `public.refresh_chat_stream_lock(p_user_id, p_lock_token, p_ttl_seconds)`
--        - `public.release_chat_stream_lock(p_user_id, p_lock_token)`
-- ============================================================================

-- 1. Active Per-User Stream Lease Table (Zero direct client access via RLS)
create table if not exists public.active_chat_streams (
  user_id uuid primary key references auth.users(id) on delete cascade,
  lock_token text not null check (char_length(btrim(lock_token)) between 16 and 128),
  acquired_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists idx_active_chat_streams_expires_at
  on public.active_chat_streams (expires_at);

alter table public.active_chat_streams enable row level security;

-- 2. Atomic Lease Acquisition RPC
--    Inserts a new lease or takes over an expired lease (`expires_at <= clock_timestamp()`)
--    in a single linearizable `INSERT ... ON CONFLICT (user_id) DO UPDATE` statement.
create or replace function public.acquire_chat_stream_lock(
  p_user_id uuid,
  p_lock_token text,
  p_ttl_seconds integer default 60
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
  v_now timestamptz := clock_timestamp();
  v_ttl_sec integer := least(greatest(coalesce(p_ttl_seconds, 60), 10), 300);
  v_expires_at timestamptz := v_now + make_interval(secs => v_ttl_sec);
  v_token text := btrim(coalesce(p_lock_token, ''));
  v_acquired_expires timestamptz;
  v_existing_expires timestamptz;
  v_retry_after integer;
begin
  if p_user_id is null then
    raise exception 'INVALID_USER_ID';
  end if;

  if char_length(v_token) < 16 or char_length(v_token) > 128 then
    raise exception 'INVALID_LOCK_TOKEN';
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  -- Opportunistic lightweight cleanup of expired stale leases (~2% of calls)
  if random() < 0.02 then
    delete from public.active_chat_streams
     where expires_at <= v_now;
  end if;

  insert into public.active_chat_streams (
    user_id,
    lock_token,
    acquired_at,
    updated_at,
    expires_at
  )
  values (
    p_user_id,
    v_token,
    v_now,
    v_now,
    v_expires_at
  )
  on conflict (user_id) do update
    set lock_token = excluded.lock_token,
        acquired_at = excluded.acquired_at,
        updated_at = excluded.updated_at,
        expires_at = excluded.expires_at
  where public.active_chat_streams.expires_at <= v_now
  returning expires_at into v_acquired_expires;

  if found then
    return jsonb_build_object(
      'acquired', true,
      'expires_at', v_acquired_expires,
      'retry_after_seconds', 0
    );
  end if;

  select acs.expires_at
    into v_existing_expires
    from public.active_chat_streams acs
   where acs.user_id = p_user_id;

  v_retry_after := greatest(
    1,
    least(
      v_ttl_sec,
      coalesce(ceil(extract(epoch from (v_existing_expires - v_now)))::integer, 5)
    )
  );

  return jsonb_build_object(
    'acquired', false,
    'expires_at', v_existing_expires,
    'retry_after_seconds', v_retry_after
  );
end;
$$;

revoke all on function public.acquire_chat_stream_lock(uuid, text, integer) from public, anon;
grant execute on function public.acquire_chat_stream_lock(uuid, text, integer) to authenticated, service_role;

-- 3. Heartbeat Lease Renewal RPC (token-verified, never revives expired/replaced locks)
create or replace function public.refresh_chat_stream_lock(
  p_user_id uuid,
  p_lock_token text,
  p_ttl_seconds integer default 60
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
  v_now timestamptz := clock_timestamp();
  v_ttl_sec integer := least(greatest(coalesce(p_ttl_seconds, 60), 10), 300);
  v_new_expires timestamptz := v_now + make_interval(secs => v_ttl_sec);
  v_token text := btrim(coalesce(p_lock_token, ''));
  v_updated_expires timestamptz;
begin
  if p_user_id is null or char_length(v_token) < 16 or char_length(v_token) > 128 then
    return jsonb_build_object('refreshed', false);
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  update public.active_chat_streams acs
     set updated_at = v_now,
         expires_at = greatest(acs.expires_at, v_new_expires)
   where acs.user_id = p_user_id
     and acs.lock_token = v_token
     and acs.expires_at > v_now
  returning acs.expires_at into v_updated_expires;

  if not found then
    return jsonb_build_object('refreshed', false);
  end if;

  return jsonb_build_object(
    'refreshed', true,
    'expires_at', v_updated_expires
  );
end;
$$;

revoke all on function public.refresh_chat_stream_lock(uuid, text, integer) from public, anon;
grant execute on function public.refresh_chat_stream_lock(uuid, text, integer) to authenticated, service_role;

-- 4. Atomic Token-Verified Lease Release RPC
--    Matches both `user_id` AND `lock_token` so a delayed teardown can never
--    accidentally release a subsequent stream's newly acquired lock.
create or replace function public.release_chat_stream_lock(
  p_user_id uuid,
  p_lock_token text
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
  v_token text := btrim(coalesce(p_lock_token, ''));
begin
  if p_user_id is null or char_length(v_token) < 16 or char_length(v_token) > 128 then
    return jsonb_build_object('released', false);
  end if;

  if v_caller_role is distinct from 'service_role' and v_caller_uid is distinct from p_user_id then
    raise exception 'UNAUTHORIZED';
  end if;

  delete from public.active_chat_streams acs
   where acs.user_id = p_user_id
     and acs.lock_token = v_token;

  return jsonb_build_object('released', found);
end;
$$;

revoke all on function public.release_chat_stream_lock(uuid, text) from public, anon;
grant execute on function public.release_chat_stream_lock(uuid, text) to authenticated, service_role;
