# ChatPhoton AI — Supabase Setup & SQL Migration Guide

This guide walks through connecting **ChatPhoton AI** to a hosted **Supabase** PostgreSQL + Auth project while enforcing Row Level Security (RLS) and server-side session verification.

---

## 1. Create a Supabase Project

1. Open [https://supabase.com/dashboard](https://supabase.com/dashboard) and click **New project**.
2. Choose an organization, set a strong database password, and pick the region closest to your users.
3. Wait for the database and Auth services to finish provisioning (~1–2 minutes).

---

## 2. Populate `.env.local`

Copy `.env.example` to `.env.local` in the project root:

```bash
cp .env.example .env.local
```

In your Supabase Dashboard, navigate to **Project Settings → API** and fill in:

```dotenv
# Public (safe for browser; protected by strict PostgreSQL Row Level Security)
NEXT_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-or-publishable-key>
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Server-only secrets (NEVER prefix with NEXT_PUBLIC_)
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>
GEMINI_API_KEY=<your-google-gemini-api-key>
```

> **Security Note:** `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS and is read exclusively inside `src/lib/security/env.ts` (`server-only`). Never expose it to client components.

---

## 3. Configure Supabase Authentication URLs

In the Supabase Dashboard, go to **Authentication → URL Configuration**:

1. **Site URL:**
   - Local development: `http://localhost:3000`
   - Production (Vercel): `https://chatphoton.ai`
2. **Redirect URLs** — add all URLs below:
   - `http://localhost:3000/auth/callback`
   - `http://localhost:3000/auth/callback**`
   - `http://localhost:3000/reset-password`
   - `https://chatphoton.ai/auth/callback`
   - `https://chatphoton.ai/auth/callback**`
   - `https://chatphoton.ai/reset-password`
3. Under **Authentication → Providers → Email**:
   - Keep **Enable Email provider** turned ON.
   - For instant local testing without SMTP, you can optionally toggle **Confirm email** OFF in development, or inspect confirmation links in **Authentication → Users** / Supabase Inbucket.

---

## 4. Run the Database Migrations (`001` & `002`)

### Option A — Supabase Dashboard SQL Editor (Fastest)
1. Open **SQL Editor → New query** in the Supabase Dashboard.
2. Paste and run [`supabase/migrations/001_initial_schema.sql`](../supabase/migrations/001_initial_schema.sql), confirming `Success. No rows returned`.
3. Paste and run [`supabase/migrations/002_storage_and_phase5.sql`](../supabase/migrations/002_storage_and_phase5.sql) to provision the private `chat-attachments` Storage bucket, per-user `storage.objects` RLS policies, and the `messages.metadata` column for AI tool traces and grounding citations.

### Option B — Supabase CLI
```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```

---

## 5. What the Migrations Provision

| Object | Purpose |
| --- | --- |
| `public.profiles` | `id` (`auth.users` FK `ON DELETE CASCADE`), `display_name`, `avatar_url`, `created_at` |
| `public.conversations` | `id`, `user_id`, `title`, `model`, `pinned`, `created_at`, `updated_at` |
| `public.messages` | `id`, `conversation_id`, `user_id`, `role`, `content`, `attachments` (`jsonb`), `metadata` (`jsonb`), `created_at` |
| `public.user_preferences` | `id`, `user_id` (`UNIQUE`), `theme`, `default_model`, `language`, `system_instruction`, `created_at` |
| `storage.buckets` (`chat-attachments`) | Private 10 MB multimodal bucket for PNG/JPEG/WEBP/GIF, PDF, and code/text files |
| `storage.objects` RLS Policies | Enforces `(storage.foldername(name))[1] = (select auth.uid())::text` for `SELECT`, `INSERT`, `UPDATE`, `DELETE` |
| `trg_conversations_set_updated_at` | Auto-updates `conversations.updated_at` on row edits |
| `trg_messages_touch_conversation` | Bumps parent `conversations.updated_at` when a new message is inserted |
| `on_auth_user_created` (`handle_new_user`) | `SECURITY DEFINER` (`SET search_path = ''`) trigger auto-creating `profiles` + `user_preferences` on sign-up |
| Row Level Security Policies | Enforces `(select auth.uid()) = id / user_id` on all 4 tables + parent conversation ownership check on `messages` |

---

## 6. Verify Your Setup

1. Run `npm run dev` and open `http://localhost:3000`.
2. With Supabase env vars configured, unauthenticated visits automatically redirect to `/login`.
3. Create an account at `/signup`. In **Table Editor**, confirm a row was automatically created in both `profiles` and `user_preferences`.
4. Start a conversation, rename/pin it, or update preferences in **Settings** — refresh the browser and verify your session, profile card, and conversations persist cleanly.
