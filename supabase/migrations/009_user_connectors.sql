-- ============================================================================
-- ChatPhoton AI — Migration 009: User Connectors & Code Edit Proposals
-- ============================================================================
-- Scope:
--   1. `public.user_connectors`: per-user encrypted external connector
--      credentials (AES-256-GCM ciphertext, IV, authentication tag, and
--      key_version for rotation). Plaintext tokens never reach PostgreSQL.
--   2. `public.connector_edit_proposals`: user-reviewed repository edit
--      proposals (`pending` -> `applying` -> `applied` / `rejected` / `failed`)
--      with idempotency keys and database-level JSON shape & byte-size checks.
--   3. Indexes on `(user_id, provider)` and `(user_id, status, created_at desc)`.
--   4. `public.set_updated_at()` triggers on both tables, plus a BEFORE UPDATE
--      guard on `connector_edit_proposals` that blocks edits to sealed columns,
--      reopening `applied`/`rejected` rows, and illegal status transitions.
--   5. Strict owner-only RLS (`(select auth.uid()) = user_id`) for
--      SELECT, INSERT, UPDATE, and DELETE on both tables.
--   6. PostgREST schema cache reload notification.
--
-- Explicit non-scope: migrations 001–008.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. JSONB Validator for Proposal File Payloads (shape + byte-size bounds)
-- ----------------------------------------------------------------------------

-- Validates each element of `connector_edit_proposals.files_json`:
--   { path: string, action: 'create'|'update'|'delete', content?: string, diffPreview: string }
-- Enforces path security, max 10 files, 100 KiB per-file content, and 250 KiB total content at the database layer.
create or replace function public.is_valid_connector_proposal_files(p_files jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_path text;
  v_seg text;
  v_action text;
  v_has_content boolean;
  v_file_bytes integer;
  v_total_content_bytes integer := 0;
begin
  if p_files is null or pg_catalog.jsonb_typeof(p_files) <> 'array' then
    return false;
  end if;

  -- Server & DB cap: 1..10 files per proposal
  if pg_catalog.jsonb_array_length(p_files) < 1
     or pg_catalog.jsonb_array_length(p_files) > 10 then
    return false;
  end if;

  -- Total serialized payload cap: 2 MiB
  if pg_catalog.octet_length(p_files::text) > 2097152 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_files)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    if pg_catalog.jsonb_typeof(v_elem->'path') <> 'string' then
      return false;
    end if;
    v_path := v_elem->>'path';
    if pg_catalog.char_length(pg_catalog.btrim(v_path)) < 1
       or v_path <> pg_catalog.btrim(v_path)
       or pg_catalog.octet_length(v_path) > 1024 then
      return false;
    end if;

    -- Reject leading/trailing '/', backslashes, empty segments, control chars, or Windows drive paths.
    -- (NUL can never occur in PostgreSQL text, and '\x00' fails to compile in an ARE bracket.)
    if pg_catalog.left(v_path, 1) = '/'
       or pg_catalog.right(v_path, 1) = '/'
       or pg_catalog.strpos(v_path, '\') > 0
       or pg_catalog.strpos(v_path, '//') > 0
       or v_path ~ '[\x01-\x1f\x7f]'
       or v_path ~ '^[A-Za-z]:' then
      return false;
    end if;

    foreach v_seg in array pg_catalog.string_to_array(v_path, '/')
    loop
      if v_seg in ('', '.', '..')
         or pg_catalog.lower(v_seg) = '.git'
         or pg_catalog.lower(v_seg) like '.git.%' then
        return false;
      end if;
    end loop;

    v_action := v_elem->>'action';
    if v_action is null or v_action not in ('create', 'update', 'delete') then
      return false;
    end if;

    v_has_content := (v_elem ? 'content') and pg_catalog.jsonb_typeof(v_elem->'content') <> 'null';

    if v_action in ('create', 'update') then
      if not v_has_content or pg_catalog.jsonb_typeof(v_elem->'content') <> 'string' then
        return false;
      end if;
      -- Per-file content cap: 100 KiB (102,400 bytes)
      v_file_bytes := pg_catalog.octet_length(v_elem->>'content');
      if v_file_bytes > 102400 then
        return false;
      end if;
      v_total_content_bytes := v_total_content_bytes + v_file_bytes;
      -- Total proposal content cap: 250 KiB (256,000 bytes)
      if v_total_content_bytes > 256000 then
        return false;
      end if;
    else
      -- 'delete': content must be omitted or null
      if v_has_content then
        return false;
      end if;
    end if;

    if pg_catalog.jsonb_typeof(v_elem->'diffPreview') <> 'string' then
      return false;
    end if;
    -- Per-file diff preview cap: 512 KiB
    if pg_catalog.octet_length(v_elem->>'diffPreview') > 524288 then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Tables
-- ----------------------------------------------------------------------------

create table if not exists public.user_connectors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('github')),
  auth_type text not null default 'pat' check (auth_type in ('pat', 'oauth')),
  account_login text not null check (char_length(btrim(account_login)) between 1 and 255),
  account_avatar_url text check (account_avatar_url is null or char_length(account_avatar_url) <= 2048),
  encrypted_token text not null check (char_length(btrim(encrypted_token)) between 1 and 16384),
  token_iv text not null check (char_length(btrim(token_iv)) between 1 and 256),
  token_auth_tag text not null check (char_length(btrim(token_auth_tag)) between 1 and 256),
  key_version smallint not null default 1 check (key_version >= 1),
  scopes text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_connectors_user_provider_key unique (user_id, provider)
);

create table if not exists public.connector_edit_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('github')),
  owner text not null check (char_length(btrim(owner)) between 1 and 255),
  repo text not null check (char_length(btrim(repo)) between 1 and 255),
  base_branch text not null check (char_length(btrim(base_branch)) between 1 and 255),
  base_sha text not null check (char_length(btrim(base_sha)) between 7 and 128),
  target_branch text not null check (char_length(btrim(target_branch)) between 1 and 255),
  title text not null check (char_length(btrim(title)) between 1 and 300),
  description text not null default '' check (char_length(description) <= 32768),
  files_json jsonb not null
    check (
      jsonb_typeof(files_json) = 'array'
      and octet_length(files_json::text) <= 2097152
      and public.is_valid_connector_proposal_files(files_json)
    ),
  status text not null default 'pending'
    check (status in ('pending', 'applying', 'applied', 'rejected', 'failed')),
  idempotency_key text not null
    check (char_length(btrim(idempotency_key)) between 8 and 128),
  pr_number integer check (pr_number is null or pr_number > 0),
  pr_url text check (pr_url is null or char_length(pr_url) <= 2048),
  commit_sha text check (commit_sha is null or char_length(btrim(commit_sha)) between 7 and 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint connector_edit_proposals_user_idempotency_key unique (user_id, idempotency_key),
  constraint connector_edit_proposals_pr_url_github check (
    pr_url is null or pr_url ~ '^https://github\.com/[^/]+/[^/]+/pull/[0-9]+$'
  ),
  constraint connector_edit_proposals_safe_target_branch check (
    lower(btrim(target_branch)) not in ('main', 'master')
    and lower(btrim(target_branch)) <> lower(btrim(base_branch))
    and target_branch like 'photon-ai/%'
  )
);

-- ----------------------------------------------------------------------------
-- 3. Indexes
-- ----------------------------------------------------------------------------

create index if not exists idx_user_connectors_user_provider
  on public.user_connectors (user_id, provider);

create index if not exists idx_connector_edit_proposals_user_provider
  on public.connector_edit_proposals (user_id, provider);

create index if not exists idx_connector_edit_proposals_user_status_created
  on public.connector_edit_proposals (user_id, status, created_at desc);

-- ----------------------------------------------------------------------------
-- 4. Triggers (reuses `public.set_updated_at()` from migration 001)
-- ----------------------------------------------------------------------------

drop trigger if exists trg_user_connectors_set_updated_at on public.user_connectors;
create trigger trg_user_connectors_set_updated_at
  before update on public.user_connectors
  for each row
  execute function public.set_updated_at();

-- Owner-writable rows (RLS) must not be tamperable through PostgREST:
--   * sealed columns (everything covered by the server integrity MAC, plus
--     identity/timestamps) are immutable after insert;
--   * `applied` and `rejected` are terminal;
--   * only server workflow transitions are allowed:
--       pending|failed -> applying|rejected, applying -> applying|applied|failed;
--   * PR result columns may only change on the transition into `applied`.
create or replace function public.guard_connector_edit_proposal_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.provider is distinct from old.provider
     or new.owner is distinct from old.owner
     or new.repo is distinct from old.repo
     or new.base_branch is distinct from old.base_branch
     or new.base_sha is distinct from old.base_sha
     or new.target_branch is distinct from old.target_branch
     or new.title is distinct from old.title
     or new.description is distinct from old.description
     or new.files_json is distinct from old.files_json
     or new.idempotency_key is distinct from old.idempotency_key
     or new.created_at is distinct from old.created_at then
    raise exception 'connector_edit_proposals: sealed columns are immutable'
      using errcode = '42501';
  end if;

  if old.status in ('applied', 'rejected') then
    raise exception 'connector_edit_proposals: % proposals are final', old.status
      using errcode = '42501';
  end if;

  if not (
    (old.status in ('pending', 'failed') and new.status in ('applying', 'rejected'))
    or (old.status = 'applying' and new.status in ('applying', 'applied', 'failed'))
  ) then
    raise exception 'connector_edit_proposals: illegal status transition % -> %', old.status, new.status
      using errcode = '42501';
  end if;

  if new.status <> 'applied'
     and (new.pr_url is distinct from old.pr_url
          or new.pr_number is distinct from old.pr_number
          or new.commit_sha is distinct from old.commit_sha) then
    raise exception 'connector_edit_proposals: pull request fields are set only when applied'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_connector_edit_proposal_update() from public, anon, authenticated;

drop trigger if exists trg_connector_edit_proposals_guard_update on public.connector_edit_proposals;
create trigger trg_connector_edit_proposals_guard_update
  before update on public.connector_edit_proposals
  for each row
  execute function public.guard_connector_edit_proposal_update();

drop trigger if exists trg_connector_edit_proposals_set_updated_at on public.connector_edit_proposals;
create trigger trg_connector_edit_proposals_set_updated_at
  before update on public.connector_edit_proposals
  for each row
  execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (strict owner-only across SELECT/INSERT/UPDATE/DELETE)
-- ----------------------------------------------------------------------------

alter table public.user_connectors enable row level security;
alter table public.connector_edit_proposals enable row level security;

drop policy if exists "user_connectors_select_own" on public.user_connectors;
create policy "user_connectors_select_own"
  on public.user_connectors
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "user_connectors_insert_own" on public.user_connectors;
create policy "user_connectors_insert_own"
  on public.user_connectors
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_connectors_update_own" on public.user_connectors;
create policy "user_connectors_update_own"
  on public.user_connectors
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_connectors_delete_own" on public.user_connectors;
create policy "user_connectors_delete_own"
  on public.user_connectors
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "connector_edit_proposals_select_own" on public.connector_edit_proposals;
create policy "connector_edit_proposals_select_own"
  on public.connector_edit_proposals
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "connector_edit_proposals_insert_own" on public.connector_edit_proposals;
create policy "connector_edit_proposals_insert_own"
  on public.connector_edit_proposals
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "connector_edit_proposals_update_own" on public.connector_edit_proposals;
create policy "connector_edit_proposals_update_own"
  on public.connector_edit_proposals
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "connector_edit_proposals_delete_own" on public.connector_edit_proposals;
create policy "connector_edit_proposals_delete_own"
  on public.connector_edit_proposals
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

notify pgrst, 'reload schema';

commit;
