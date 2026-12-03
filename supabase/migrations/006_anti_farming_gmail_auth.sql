-- ============================================================================
-- ChatPhoton AI — Migration 006: Anti-Farming Auth Policy & Canonical Gmail Uniqueness
-- ============================================================================
-- Enforces at the PostgreSQL database layer:
--   1. Deterministic `public.canonicalize_email(text)` normalizing Gmail
--      `.` and `+alias` variants (plus `@googlemail.com`) to `<base>@gmail.com`.
--   2. `public.profiles.canonical_email` with a strict partial `UNIQUE` index
--      (`idx_profiles_canonical_email_unique`) and PostgREST tamper-protection.
--   3. `BEFORE INSERT OR UPDATE OF email ON auth.users` trigger
--      (`trg_auth_users_enforce_gmail_anti_farming`) with advisory locking:
--        - Restricts email/password registrations & email changes strictly to
--          `@gmail.com` addresses (blocking temp-mail & custom domains even on
--          direct GoTrue REST API calls).
--        - Blocks canonical Gmail duplicates across both Email/Password and
--          Google OAuth accounts (`j.doe@gmail.com` vs `jdoe+2@gmail.com`).
--   4. `service_role`-only `public.check_canonical_email_conflict(text, uuid)`
--      RPC for zero-enumeration server-side pre-checks in Next.js Auth Actions.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Deterministic Email Canonicalization Helper (`public.canonicalize_email`)
-- ----------------------------------------------------------------------------

create or replace function public.canonicalize_email(p_email text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_clean text;
  v_at_pos integer;
  v_local text;
  v_domain text;
begin
  if p_email is null then
    return null;
  end if;

  v_clean := lower(btrim(p_email));
  if v_clean = '' or char_length(v_clean) > 254 or v_clean ~ '\s' then
    return null;
  end if;

  v_at_pos := position('@' in v_clean);
  if v_at_pos <= 1 or v_at_pos >= char_length(v_clean) then
    return null;
  end if;

  v_local := left(v_clean, v_at_pos - 1);
  v_domain := substring(v_clean from v_at_pos + 1);

  if position('@' in v_domain) > 0 or position('.' in v_domain) = 0 then
    return null;
  end if;

  if v_domain in ('gmail.com', 'googlemail.com') then
    if left(v_local, 1) = '+' then
      return null;
    end if;
    -- Strip +alias subaddressing first, then strip all dots from local-part
    v_local := split_part(v_local, '+', 1);
    v_local := replace(v_local, '.', '');
    if v_local = '' then
      return null;
    end if;
    return v_local || '@gmail.com';
  end if;

  return v_local || '@' || v_domain;
end;
$$;

revoke all on function public.canonicalize_email(text) from public, anon, authenticated;
grant execute on function public.canonicalize_email(text) to service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    execute 'grant execute on function public.canonicalize_email(text) to supabase_auth_admin';
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Extend `public.profiles` with Protected Unique `canonical_email`
-- ----------------------------------------------------------------------------

alter table public.profiles
  add column if not exists canonical_email text
    check (
      canonical_email is null
      or (
        canonical_email = lower(btrim(canonical_email))
        and char_length(canonical_email) between 3 and 254
      )
    );

-- Backfill existing profiles idempotently (deduplicating safely by earliest user if needed)
with ranked_profiles as (
  select
    p.id,
    public.canonicalize_email(u.email) as derived_canonical,
    row_number() over (
      partition by public.canonicalize_email(u.email)
      order by u.created_at asc nulls last, p.created_at asc, p.id asc
    ) as rn
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.canonical_email is null
    and public.canonicalize_email(u.email) is not null
)
update public.profiles p
   set canonical_email = r.derived_canonical
  from ranked_profiles r
 where p.id = r.id
   and r.rn = 1
   and not exists (
     select 1
       from public.profiles existing
      where existing.canonical_email = r.derived_canonical
        and existing.id <> p.id
   );

create unique index if not exists idx_profiles_canonical_email_unique
  on public.profiles (canonical_email)
  where canonical_email is not null;

-- Prevent `authenticated` / `anon` clients from mutating or clearing `canonical_email`
-- via PostgREST (`profiles_insert_own` / `profiles_update_own`).
create or replace function public.protect_profile_canonical_email()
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
  trusted_mutation boolean := coalesce(
    current_setting('app.trusted_canonical_email_mutation', true),
    ''
  ) = 'on';
  v_auth_email text;
begin
  if not trusted_mutation and jwt_role in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      select u.email
        into v_auth_email
        from auth.users u
       where u.id = new.id;
      new.canonical_email := public.canonicalize_email(v_auth_email);
    elsif tg_op = 'UPDATE' then
      new.canonical_email := old.canonical_email;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_protect_canonical_email on public.profiles;
create trigger trg_profiles_protect_canonical_email
  before insert or update on public.profiles
  for each row
  execute function public.protect_profile_canonical_email();

-- ----------------------------------------------------------------------------
-- 3. `auth.users` Anti-Farming Trigger (`@gmail.com` Gate + Canonical Uniqueness)
-- ----------------------------------------------------------------------------

create or replace function public.enforce_auth_user_anti_farming()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw_email text := btrim(coalesce(new.email, ''));
  v_lower_email text := lower(v_raw_email);
  v_canonical text;
  v_provider text := lower(btrim(coalesce(new.raw_app_meta_data ->> 'provider', 'email')));
  v_providers jsonb := coalesce(new.raw_app_meta_data -> 'providers', '[]'::jsonb);
  v_is_oauth boolean := false;
  v_check_email_domain boolean := false;
begin
  -- Identify federated OAuth sign-ins (e.g. Google OAuth)
  if v_provider <> '' and v_provider <> 'email' then
    v_is_oauth := true;
  elsif jsonb_typeof(v_providers) = 'array' and (v_providers ? 'google') then
    v_is_oauth := true;
  end if;

  if tg_op = 'INSERT' then
    v_check_email_domain := not v_is_oauth;
  elsif tg_op = 'UPDATE' and (new.email is distinct from old.email) then
    v_check_email_domain := not v_is_oauth;
  end if;

  -- 1. Email/password registrations & email updates must strictly use @gmail.com
  if v_check_email_domain then
    if v_lower_email = ''
       or v_lower_email !~ '^[^@\s]+@gmail\.com$'
       or left(split_part(v_lower_email, '@', 1), 1) = '+'
    then
      raise exception 'EMAIL_DOMAIN_NOT_ALLOWED: Only @gmail.com addresses are permitted for email registration.'
        using errcode = '23514';
    end if;
  end if;

  -- 2. Canonical uniqueness check across all providers (blocks `.` and `+alias` duplicates)
  if v_lower_email <> '' and (tg_op = 'INSERT' or (new.email is distinct from old.email)) then
    v_canonical := public.canonicalize_email(v_lower_email);
    if v_canonical is null then
      raise exception 'INVALID_EMAIL_ADDRESS: Unable to derive a valid canonical email address.'
        using errcode = '23514';
    end if;

    -- Serialize concurrent registration attempts targeting the same canonical inbox
    perform pg_advisory_xact_lock(
      hashtextextended('chatphoton:canonical_email:' || v_canonical, 0)
    );

    if exists (
      select 1
        from auth.users u
       where u.id is distinct from new.id
         and u.email is not null
         and public.canonicalize_email(u.email) = v_canonical
    ) or exists (
      select 1
        from public.profiles p
       where p.id is distinct from new.id
         and p.canonical_email = v_canonical
    ) then
      raise exception 'CANONICAL_EMAIL_EXISTS: An account with this Gmail address already exists.'
        using errcode = '23505';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_auth_users_enforce_gmail_anti_farming on auth.users;
create trigger trg_auth_users_enforce_gmail_anti_farming
  before insert or update of email on auth.users
  for each row
  execute function public.enforce_auth_user_anti_farming();

-- ----------------------------------------------------------------------------
-- 4. Provision & Sync `canonical_email` on `public.profiles`
-- ----------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  derived_name text;
  derived_avatar text;
  derived_canonical text;
begin
  derived_name := nullif(
    btrim(
      coalesce(
        new.raw_user_meta_data ->> 'display_name',
        new.raw_user_meta_data ->> 'full_name',
        new.raw_user_meta_data ->> 'name',
        split_part(coalesce(new.email, ''), '@', 1)
      )
    ),
    ''
  );

  if derived_name is not null and char_length(derived_name) > 80 then
    derived_name := left(derived_name, 80);
  end if;

  derived_avatar := nullif(
    btrim(
      coalesce(
        new.raw_user_meta_data ->> 'avatar_url',
        new.raw_user_meta_data ->> 'picture',
        ''
      )
    ),
    ''
  );

  derived_canonical := public.canonicalize_email(new.email);

  perform set_config('app.trusted_canonical_email_mutation', 'on', true);

  insert into public.profiles (id, display_name, avatar_url, canonical_email)
  values (new.id, derived_name, derived_avatar, derived_canonical)
  on conflict (id) do update
    set canonical_email = coalesce(excluded.canonical_email, public.profiles.canonical_email),
        display_name = coalesce(public.profiles.display_name, excluded.display_name),
        avatar_url = coalesce(public.profiles.avatar_url, excluded.avatar_url);

  insert into public.user_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

create or replace function public.sync_profile_canonical_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    perform set_config('app.trusted_canonical_email_mutation', 'on', true);
    update public.profiles
       set canonical_email = public.canonicalize_email(new.email)
     where id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_updated on auth.users;
create trigger on_auth_user_email_updated
  after update of email on auth.users
  for each row
  execute function public.sync_profile_canonical_email();

-- ----------------------------------------------------------------------------
-- 5. Server-Only Canonical Conflict Pre-Check RPC (`service_role` Only)
-- ----------------------------------------------------------------------------

create or replace function public.check_canonical_email_conflict(
  p_email text,
  p_exclude_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_canonical text := public.canonicalize_email(p_email);
  v_conflict boolean := false;
begin
  if v_canonical is null then
    return jsonb_build_object(
      'valid', false,
      'canonical_email', null,
      'conflict', false
    );
  end if;

  select (
    exists (
      select 1
        from auth.users u
       where (p_exclude_user_id is null or u.id is distinct from p_exclude_user_id)
         and u.email is not null
         and public.canonicalize_email(u.email) = v_canonical
    )
    or exists (
      select 1
        from public.profiles p
       where (p_exclude_user_id is null or p.id is distinct from p_exclude_user_id)
         and p.canonical_email = v_canonical
    )
  ) into v_conflict;

  return jsonb_build_object(
    'valid', true,
    'canonical_email', v_canonical,
    'conflict', coalesce(v_conflict, false)
  );
end;
$$;

revoke all on function public.check_canonical_email_conflict(text, uuid) from public, anon, authenticated;
grant execute on function public.check_canonical_email_conflict(text, uuid) to service_role;
