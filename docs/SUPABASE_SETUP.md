# ChatPhoton AI — Supabase Setup & SQL Migration Guide

This guide walks through connecting **ChatPhoton AI** to a hosted **Supabase** PostgreSQL + Auth project while enforcing Row Level Security (RLS), atomic daily quotas, redeem-code activation, and server-side session verification.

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

# Optional comma-separated administrator emails for /admin & /api/admin/*
ADMIN_EMAILS=you@example.com

# Optional cloud OpenAI-compatible inference API (e.g. OpenRouter, Featherless, RunPod)
OPENAI_COMPAT_BASE_URL=https://openrouter.ai/api/v1
OPENAI_COMPAT_API_KEY=<your-cloud-provider-api-key>
CLOUD_MODEL_QWEN_3B=
CLOUD_MODEL_QWEN_3B_UNCENSORED=
CLOUD_MODEL_DOLPHIN_12B=
```

> **Security Note:** `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_EMAILS`, and AI API keys are read exclusively inside `src/lib/security/env.ts` (`server-only`) and are never exposed to client bundles.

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
3. Under **Authentication → Providers → Google (Primary Recommended)**:
   - Turn **Enable Sign in with Google** ON.
   - Add your Google Cloud OAuth 2.0 **Client ID** and **Client Secret**, and register `https://<your-project-ref>.supabase.co/auth/v1/callback` under **Authorized redirect URIs** in Google Cloud Console.
4. Under **Authentication → Providers → Email**:
   - Keep **Enable Email provider** turned ON (restricted strictly to `@gmail.com` with canonical `.` and `+alias` uniqueness enforced by the app and Migration `006`).
   - Keep **Confirm email** turned ON in production to verify Gmail inbox ownership. For instant local testing without SMTP, you can optionally toggle **Confirm email** OFF in development, or inspect confirmation links in **Authentication → Users** / Supabase Inbucket.

---

## 4. Run the Database Migrations (`001` through `006`)

### Option A — Supabase Dashboard SQL Editor (Fastest)
1. Open **SQL Editor → New query** in the Supabase Dashboard.
2. Paste and run [`supabase/migrations/001_initial_schema.sql`](../supabase/migrations/001_initial_schema.sql), confirming `Success. No rows returned`.
3. Paste and run [`supabase/migrations/002_storage_and_phase5.sql`](../supabase/migrations/002_storage_and_phase5.sql) to provision the private `chat-attachments` Storage bucket, per-user `storage.objects` RLS policies, and the `messages.metadata` column for AI tool traces and grounding citations.
4. Paste and run [`supabase/migrations/003_monetization_and_quotas.sql`](../supabase/migrations/003_monetization_and_quotas.sql) to provision Free/Pro plan columns on `profiles`, the `daily_usage`, `redeem_codes`, and `redeem_redemptions` tables with strict RLS, and the atomic `consume_daily_quota` and `redeem_pro_code` RPC functions.
5. Paste and run [`supabase/migrations/004_security_hardening.sql`](../supabase/migrations/004_security_hardening.sql) and [`supabase/migrations/005_chat_stream_concurrency_lock.sql`](../supabase/migrations/005_chat_stream_concurrency_lock.sql).
6. Paste and run [`supabase/migrations/006_anti_farming_gmail_auth.sql`](../supabase/migrations/006_anti_farming_gmail_auth.sql) to enforce `@gmail.com`-only email registrations and canonical Gmail uniqueness (blocking `.` and `+alias` duplicate accounts) across `auth.users` and `public.profiles`.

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
| `public.profiles` | `id` (`auth.users` FK `ON DELETE CASCADE`), `display_name`, `avatar_url`, `plan` (`'free' \| 'pro'`), `pro_expires_at`, `created_at` |
| `trg_profiles_protect_plan_columns` | Blocks direct client self-upgrades of `plan` / `pro_expires_at` via PostgREST |
| `public.conversations` | `id`, `user_id`, `title`, `model`, `pinned`, `created_at`, `updated_at` |
| `public.messages` | `id`, `conversation_id`, `user_id`, `role`, `content`, `attachments` (`jsonb`), `metadata` (`jsonb`), `created_at` |
| `public.user_preferences` | `id`, `user_id` (`UNIQUE`), `theme`, `default_model`, `language`, `system_instruction`, `created_at` |
| `public.daily_usage` | Keyed by `(user_id, usage_date)` UTC tracking `messages_used` and `pro_model_messages_used` (`auth.uid()` read-only RLS) |
| `public.redeem_codes` | `code` (`PHOTON-XXXX-XXXX`), `duration_days`, `max_uses`, `uses_count`, `is_active`, `expires_at`, `note` (no client RLS exposure) |
| `public.redeem_redemptions` | Unique `(code_id, user_id)` audit trail (`auth.uid()` read-only RLS) |
| `public.consume_daily_quota(...)` | Atomic `SECURITY DEFINER` RPC enforcing daily Free (`10` fast) & Pro (`120` fast + `35` Pro) quotas |
| `public.redeem_pro_code(...)` | Atomic `SECURITY DEFINER` RPC validating codes, recording redemptions, and stacking `pro_expires_at` |
| `storage.buckets` (`chat-attachments`) | Private 10 MB multimodal bucket for PNG/JPEG/WEBP/GIF, PDF, and code/text files |
| `storage.objects` RLS Policies | Enforces `(storage.foldername(name))[1] = (select auth.uid())::text` for `SELECT`, `INSERT`, `UPDATE`, `DELETE` |
| `on_auth_user_created` (`handle_new_user`) | `SECURITY DEFINER` (`SET search_path = ''`) trigger auto-creating `profiles` + `user_preferences` on sign-up |

---

## 6. Verify Your Setup

1. Run `npm run dev` and open `http://localhost:3000`.
2. Sign in with an email listed in `ADMIN_EMAILS`, open `/admin`, and generate a 30-day `PHOTON-XXXX-XXXX` activation code.
3. Open `/pricing`, redeem the code, and confirm your sidebar plan badge immediately updates to **Pro** with `120` daily fast messages and `35` daily Pro-model messages unlocked.
