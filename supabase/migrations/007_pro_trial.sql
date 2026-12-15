-- ============================================================================
-- ChatPhoton AI — Migration 007: Pro Trial Claims (documentation + hardening)
-- ============================================================================
-- Scope:
--   1. Idempotently document the live `public.pro_trial_claims` table
--      (create-if-missing; no-op where it already exists).
--   2. Enable RLS with zero anon/authenticated policies; table grants are
--      `service_role` only.
--   3. Recreate `public.consume_pro_trial_message(uuid, text, integer)` with the
--      live return signature, hardened with SECURITY DEFINER and
--      `SET search_path = ''` (all relations schema-qualified; only pg_catalog
--      built-ins are used). EXECUTE is `service_role` only: the sole caller is
--      `src/lib/trialGuard.ts`, which uses a service-role client.
--
-- Explicit non-scope: migrations 001–006 and `public.canonicalize_email`.
-- ============================================================================

begin;

create table if not exists public.pro_trial_claims (
  id uuid primary key default gen_random_uuid(),
  normalized_email text not null unique,
  user_id uuid,
  messages_used integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.pro_trial_claims enable row level security;

-- Defensive: drop any anon/authenticated policy that may exist on the live table.
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'pro_trial_claims'
      and (roles && array['anon', 'authenticated', 'public']::name[])
  loop
    execute pg_catalog.format('drop policy %I on public.pro_trial_claims', pol.policyname);
  end loop;
end;
$$;

revoke all on table public.pro_trial_claims from public, anon, authenticated;
grant select, insert, update, delete on table public.pro_trial_claims to service_role;

create or replace function public.consume_pro_trial_message(
  p_user_id uuid,
  p_normalized_email text,
  p_limit integer default 3
)
returns table (allowed boolean, messages_used integer, messages_remaining integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_used integer;
begin
  if p_normalized_email is null or pg_catalog.btrim(p_normalized_email) = ''
     or p_limit is null or p_limit < 0 then
    return query select false, 0, 0;
    return;
  end if;

  -- Ensure the claim row exists, then lock it to serialize concurrent consumers.
  insert into public.pro_trial_claims as c (normalized_email, user_id, messages_used)
  values (p_normalized_email, p_user_id, 0)
  on conflict (normalized_email) do nothing;

  select c.messages_used
    into v_used
  from public.pro_trial_claims as c
  where c.normalized_email = p_normalized_email
  for update;

  if v_used < p_limit then
    update public.pro_trial_claims as c
       set messages_used = c.messages_used + 1,
           user_id = coalesce(c.user_id, p_user_id),
           updated_at = pg_catalog.now()
     where c.normalized_email = p_normalized_email
    returning c.messages_used into v_used;

    return query select true, v_used, greatest(p_limit - v_used, 0);
  else
    return query select false, v_used, 0;
  end if;
end;
$$;

revoke all on function public.consume_pro_trial_message(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.consume_pro_trial_message(uuid, text, integer) to service_role;

notify pgrst, 'reload schema';

commit;
