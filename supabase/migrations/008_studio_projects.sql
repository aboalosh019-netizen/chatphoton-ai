-- ============================================================================
-- ChatPhoton AI — Migration 008: Studio Project History (cloud-synced)
-- ============================================================================
-- Scope:
--   1. `public.studio_projects`: one row per independent Studio project
--      (title, model, latest server-allocated version, session counter,
--      active backend conversation, lightweight timeline).
--   2. `public.studio_project_versions`: immutable per-version snapshots
--      (code + its own lightweight timeline + session number).
--      Ownership is enforced at the database level by a composite foreign key
--      `(project_id, user_id) -> studio_projects (id, user_id)`.
--   3. Strict owner-only RLS (`auth.uid() = user_id`) on both tables.
--   4. Atomic, idempotent persistence RPCs (SECURITY INVOKER, so RLS applies;
--      `user_id` is always `auth.uid()`, never a parameter):
--        - public.create_studio_project(...)          project + optional v1
--        - public.append_studio_project_version(...)  locks the parent row
--          FOR UPDATE and allocates `latest_version_number + 1` server-side.
--
-- Timeline JSON never stores raw HTML/CSS/JS: the API strips code blobs before
-- persisting; the database enforces array shape and a size cap.
--
-- Explicit non-scope: migrations 001–007, quota/trial objects and their locks.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------

create table if not exists public.studio_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  model text not null check (char_length(btrim(model)) between 1 and 80),
  latest_version_number integer not null default 0
    check (latest_version_number between 0 and 10000),
  session_number integer not null default 1
    check (session_number between 1 and 10000),
  -- Matches `public.conversations.id` (uuid). No FK: a deleted conversation
  -- simply triggers a fresh Studio handoff on the client.
  active_conversation_id uuid,
  timeline_json jsonb not null default '[]'::jsonb
    check (jsonb_typeof(timeline_json) = 'array' and octet_length(timeline_json::text) <= 262144),
  idempotency_key text
    check (idempotency_key is null or idempotency_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint studio_projects_id_user_id_key unique (id, user_id)
);

create table if not exists public.studio_project_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  version_number integer not null check (version_number between 1 and 10000),
  prompt_summary text not null check (char_length(prompt_summary) <= 500),
  code text not null check (char_length(code) between 1 and 600000),
  line_count integer not null check (line_count between 1 and 200000),
  session_number integer not null default 1 check (session_number between 1 and 10000),
  timeline_json jsonb not null default '[]'::jsonb
    check (jsonb_typeof(timeline_json) = 'array' and octet_length(timeline_json::text) <= 262144),
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  created_at timestamptz not null default now(),
  -- Also serves as the (project_id, version_number asc) lookup index.
  constraint studio_project_versions_project_version_key unique (project_id, version_number),
  constraint studio_project_versions_project_idempotency_key unique (project_id, idempotency_key),
  -- Database-level ownership match: a version's owner must own its project.
  constraint studio_project_versions_project_owner_fkey
    foreign key (project_id, user_id)
    references public.studio_projects (id, user_id)
    on delete cascade
);

-- ----------------------------------------------------------------------------
-- 2. Indexes
-- ----------------------------------------------------------------------------

create index if not exists idx_studio_projects_user_updated
  on public.studio_projects (user_id, updated_at desc);

create unique index if not exists idx_studio_projects_user_idempotency
  on public.studio_projects (user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_studio_project_versions_user_id
  on public.studio_project_versions (user_id);

-- ----------------------------------------------------------------------------
-- 3. Triggers
-- ----------------------------------------------------------------------------

-- Reuses `public.set_updated_at()` from migration 001.
drop trigger if exists trg_studio_projects_set_updated_at on public.studio_projects;
create trigger trg_studio_projects_set_updated_at
  before update on public.studio_projects
  for each row
  execute function public.set_updated_at();

-- Versions are immutable snapshots: reject any rewrite of an existing row.
create or replace function public.prevent_studio_version_rewrite()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'STUDIO_VERSION_IMMUTABLE' using errcode = '23514';
end;
$$;

drop trigger if exists trg_studio_project_versions_immutable on public.studio_project_versions;
create trigger trg_studio_project_versions_immutable
  before update on public.studio_project_versions
  for each row
  execute function public.prevent_studio_version_rewrite();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (owner-only)
-- ----------------------------------------------------------------------------

alter table public.studio_projects enable row level security;
alter table public.studio_project_versions enable row level security;

drop policy if exists "studio_projects_select_own" on public.studio_projects;
create policy "studio_projects_select_own"
  on public.studio_projects
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "studio_projects_insert_own" on public.studio_projects;
create policy "studio_projects_insert_own"
  on public.studio_projects
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "studio_projects_update_own" on public.studio_projects;
create policy "studio_projects_update_own"
  on public.studio_projects
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "studio_projects_delete_own" on public.studio_projects;
create policy "studio_projects_delete_own"
  on public.studio_projects
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "studio_project_versions_select_own" on public.studio_project_versions;
create policy "studio_project_versions_select_own"
  on public.studio_project_versions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "studio_project_versions_insert_own" on public.studio_project_versions;
create policy "studio_project_versions_insert_own"
  on public.studio_project_versions
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

-- Versions are immutable: do not grant an authenticated UPDATE policy.
drop policy if exists "studio_project_versions_update_own" on public.studio_project_versions;

drop policy if exists "studio_project_versions_delete_own" on public.studio_project_versions;
create policy "studio_project_versions_delete_own"
  on public.studio_project_versions
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 5. Atomic persistence RPCs (SECURITY INVOKER: RLS + auth.uid() apply)
-- ----------------------------------------------------------------------------

-- Creates a project and (optionally) its initial v1 in one transaction.
-- Idempotent per (user, idempotency_key): a retry returns the original rows.
-- `p_version` (nullable jsonb): {prompt_summary, code, line_count, session_number, timeline}.
create or replace function public.create_studio_project(
  p_title text,
  p_model text,
  p_idempotency_key text,
  p_active_conversation_id uuid default null,
  p_session_number integer default 1,
  p_timeline jsonb default '[]'::jsonb,
  p_version jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_project public.studio_projects%rowtype;
  v_version public.studio_project_versions%rowtype;
  v_replayed boolean := false;
  v_constraint text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHENTICATED');
  end if;

  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{8,128}$' then
    return jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  end if;

  begin
    insert into public.studio_projects as p (
      user_id, title, model, latest_version_number, session_number,
      active_conversation_id, timeline_json, idempotency_key
    )
    values (
      v_uid,
      p_title,
      p_model,
      0,
      coalesce(p_session_number, 1),
      p_active_conversation_id,
      coalesce(nullif(p_timeline, 'null'::jsonb), '[]'::jsonb),
      p_idempotency_key
    )
    on conflict (user_id, idempotency_key) where idempotency_key is not null do nothing
    returning p.* into v_project;

    if v_project.id is null then
      -- Retry (or concurrent duplicate): return the original project unchanged.
      v_replayed := true;
      select p.* into v_project
      from public.studio_projects as p
      where p.user_id = v_uid
        and p.idempotency_key = p_idempotency_key;

      if v_project.id is null then
        return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
      end if;

      select v.* into v_version
      from public.studio_project_versions as v
      where v.project_id = v_project.id
        and v.idempotency_key = p_idempotency_key;
    elsif p_version is not null then
      insert into public.studio_project_versions as v (
        project_id, user_id, version_number, prompt_summary, code, line_count,
        session_number, timeline_json, idempotency_key
      )
      values (
        v_project.id,
        v_uid,
        1,
        coalesce(p_version->>'prompt_summary', ''),
        p_version->>'code',
        (p_version->>'line_count')::integer,
        coalesce((p_version->>'session_number')::integer, v_project.session_number),
        coalesce(nullif(p_version->'timeline', 'null'::jsonb), '[]'::jsonb),
        p_idempotency_key
      )
      returning v.* into v_version;

      update public.studio_projects as p
         set latest_version_number = 1,
             updated_at = pg_catalog.now()
       where p.id = v_project.id
         and p.user_id = v_uid
      returning p.* into v_project;
    end if;
  exception
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint in (
        'idx_studio_projects_user_idempotency',
        'studio_project_versions_project_idempotency_key'
      ) then
        v_replayed := true;
        select p.* into v_project
        from public.studio_projects as p
        where p.user_id = v_uid
          and p.idempotency_key = p_idempotency_key;

        if v_project.id is null then
          return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
        end if;

        select v.* into v_version
        from public.studio_project_versions as v
        where v.project_id = v_project.id
          and v.idempotency_key = p_idempotency_key;
      else
        raise;
      end if;
  end;

  return jsonb_build_object(
    'ok', true,
    'replayed', v_replayed,
    'project', to_jsonb(v_project),
    'version', case when v_version.id is null then null else to_jsonb(v_version) end
  );
end;
$$;

-- Appends the next version. Locks the parent project row FOR UPDATE, verifies
-- ownership against auth.uid(), replays an existing (project_id,
-- idempotency_key) row unchanged, and allocates `latest_version_number + 1`.
create or replace function public.append_studio_project_version(
  p_project_id uuid,
  p_idempotency_key text,
  p_prompt_summary text,
  p_code text,
  p_line_count integer,
  p_session_number integer,
  p_timeline jsonb default '[]'::jsonb,
  p_active_conversation_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_project public.studio_projects%rowtype;
  v_version public.studio_project_versions%rowtype;
  v_next integer;
  v_constraint text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHENTICATED');
  end if;

  if p_project_id is null
     or p_idempotency_key is null
     or p_idempotency_key !~ '^[A-Za-z0-9_-]{8,128}$' then
    return jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  end if;

  select p.* into v_project
  from public.studio_projects as p
  where p.id = p_project_id
    and p.user_id = v_uid
  for update;

  if v_project.id is null then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;

  select v.* into v_version
  from public.studio_project_versions as v
  where v.project_id = v_project.id
    and v.idempotency_key = p_idempotency_key;

  if v_version.id is not null then
    return jsonb_build_object(
      'ok', true,
      'replayed', true,
      'project', to_jsonb(v_project),
      'version', to_jsonb(v_version)
    );
  end if;

  v_next := v_project.latest_version_number + 1;
  if v_next > 10000 then
    return jsonb_build_object('ok', false, 'error', 'VERSION_LIMIT');
  end if;

  -- Catch concurrent idempotency_key unique_violation so parallel retries
  -- return the original record; a (project_id, version_number) collision still
  -- re-raises as 23505 instead of overwriting an existing version.
  begin
    insert into public.studio_project_versions as v (
      project_id, user_id, version_number, prompt_summary, code, line_count,
      session_number, timeline_json, idempotency_key
    )
    values (
      v_project.id,
      v_uid,
      v_next,
      coalesce(p_prompt_summary, ''),
      p_code,
      p_line_count,
      coalesce(p_session_number, v_project.session_number),
      coalesce(nullif(p_timeline, 'null'::jsonb), '[]'::jsonb),
      p_idempotency_key
    )
    returning v.* into v_version;
  exception
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'studio_project_versions_project_idempotency_key' then
        select v.* into v_version
        from public.studio_project_versions as v
        where v.project_id = v_project.id
          and v.idempotency_key = p_idempotency_key;
        if v_version.id is not null then
          select p.* into v_project
          from public.studio_projects as p
          where p.id = v_project.id
            and p.user_id = v_uid;
          return jsonb_build_object(
            'ok', true,
            'replayed', true,
            'project', to_jsonb(v_project),
            'version', to_jsonb(v_version)
          );
        end if;
      end if;
      raise;
  end;

  update public.studio_projects as p
     set latest_version_number = v_next,
         session_number = coalesce(p_session_number, p.session_number),
         active_conversation_id = p_active_conversation_id,
         timeline_json = coalesce(nullif(p_timeline, 'null'::jsonb), p.timeline_json),
         updated_at = pg_catalog.now()
   where p.id = v_project.id
     and p.user_id = v_uid
  returning p.* into v_project;

  return jsonb_build_object(
    'ok', true,
    'replayed', false,
    'project', to_jsonb(v_project),
    'version', to_jsonb(v_version)
  );
end;
$$;

revoke all on function public.create_studio_project(text, text, text, uuid, integer, jsonb, jsonb) from public, anon;
grant execute on function public.create_studio_project(text, text, text, uuid, integer, jsonb, jsonb) to authenticated;

revoke all on function public.append_studio_project_version(uuid, text, text, text, integer, integer, jsonb, uuid) from public, anon;
grant execute on function public.append_studio_project_version(uuid, text, text, text, integer, integer, jsonb, uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
