-- ============================================================================
-- ChatPhoton AI — Migration 010: Telegram Auto-Reply (Connected Business Bot)
-- ============================================================================
-- Scope:
--   1. `public.telegram_connections`: one linked Telegram account per user, its
--      active business connection, and the owner's auto-reply settings.
--   2. `public.telegram_link_codes`: one short-lived, hashed, single-use link
--      code per user (the raw code is never stored).
--   3. `public.telegram_messages`: short-term private-chat context (the server
--      deletes rows older than 7 days). The primary key makes redelivered
--      Telegram updates no-ops.
--   4. RLS enabled with ZERO `anon`/`authenticated` policies or grants: these
--      rows decide who may speak as a Telegram account and hold third-party
--      messages, so only server routes (service_role) may touch them.
--
-- Explicit non-scope: migrations 001–009 and every quota RPC.
-- ============================================================================

begin;

create table if not exists public.telegram_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  -- One Telegram account can be controlled by at most one ChatPhoton account.
  telegram_user_id bigint not null unique check (telegram_user_id > 0),
  telegram_name text not null check (char_length(btrim(telegram_name)) between 1 and 200),
  -- NULL until the owner connects the bot inside Telegram (and after they remove it).
  business_connection_id text unique
    check (business_connection_id is null or char_length(business_connection_id) between 1 and 255),
  can_reply boolean not null default false,
  enabled boolean not null default false,
  tone text not null default 'friendly' check (tone in ('friendly', 'professional', 'brief')),
  instructions text not null default '' check (char_length(instructions) <= 2000),
  show_notice boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.telegram_link_codes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);

create table if not exists public.telegram_messages (
  user_id uuid not null references public.telegram_connections(user_id) on delete cascade,
  chat_id bigint not null,
  message_id bigint not null,
  sender text not null check (sender in ('contact', 'owner', 'assistant')),
  content text not null check (char_length(content) between 1 and 4096),
  created_at timestamptz not null default now(),
  primary key (user_id, chat_id, message_id)
);

-- Retention purge (delete rows older than 7 days).
create index if not exists idx_telegram_messages_created
  on public.telegram_messages (created_at);

-- Rolling 24-hour reply caps per account and per chat.
create index if not exists idx_telegram_messages_assistant_recent
  on public.telegram_messages (user_id, created_at desc)
  where sender = 'assistant';

drop trigger if exists trg_telegram_connections_set_updated_at on public.telegram_connections;
create trigger trg_telegram_connections_set_updated_at
  before update on public.telegram_connections
  for each row
  execute function public.set_updated_at();

alter table public.telegram_connections enable row level security;
alter table public.telegram_link_codes enable row level security;
alter table public.telegram_messages enable row level security;

revoke all on table public.telegram_connections from public, anon, authenticated;
revoke all on table public.telegram_link_codes from public, anon, authenticated;
revoke all on table public.telegram_messages from public, anon, authenticated;

grant select, insert, update, delete on table public.telegram_connections to service_role;
grant select, insert, update, delete on table public.telegram_link_codes to service_role;
grant select, insert, update, delete on table public.telegram_messages to service_role;

notify pgrst, 'reload schema';

commit;
