-- ============================================================================
-- ChatPhoton AI — Migration 002: Multimodal Storage Bucket & Message Metadata
-- ============================================================================
-- Target: Supabase PostgreSQL 15+ & Supabase Storage
-- Additions:
--   1. public.messages.metadata (jsonb object for tool invocations & citations)
--   2. Private storage bucket `chat-attachments` (10 MB cap, safe MIME allowlist)
--   3. Strict per-user folder RLS policies on `storage.objects`
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend public.messages with structured metadata (tool calls & citations)
-- ----------------------------------------------------------------------------

alter table public.messages
  add column if not exists metadata jsonb not null default '{}'::jsonb
  check (jsonb_typeof(metadata) = 'object');

-- ----------------------------------------------------------------------------
-- 2. Provision private `chat-attachments` Supabase Storage bucket
-- ----------------------------------------------------------------------------
-- Files are stored under `<auth.uid()>/<conversation_id_or_staging>/<file>`
-- and served exclusively via short-lived authenticated signed URLs.
-- Executable MIME types are never permitted.

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'chat-attachments',
  'chat-attachments',
  false,
  10485760, -- 10 MB per file
  array[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
    'text/markdown',
    'text/csv',
    'application/json',
    'text/javascript',
    'application/javascript',
    'text/typescript',
    'text/html',
    'text/css',
    'text/xml',
    'application/xml'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ----------------------------------------------------------------------------
-- 3. Strict Row Level Security on storage.objects (`chat-attachments`)
-- ----------------------------------------------------------------------------
-- Enforces that authenticated users can only read, upload, update, or delete
-- objects whose first path segment equals their verified `(select auth.uid())::text`.

drop policy if exists "chat_attachments_select_own" on storage.objects;
create policy "chat_attachments_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'chat-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "chat_attachments_insert_own" on storage.objects;
create policy "chat_attachments_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'chat-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "chat_attachments_update_own" on storage.objects;
create policy "chat_attachments_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'chat-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'chat-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "chat_attachments_delete_own" on storage.objects;
create policy "chat_attachments_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'chat-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
