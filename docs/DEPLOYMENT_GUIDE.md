# ChatPhoton AI — Vercel + Supabase Production Deployment Guide

This checklist covers launching **ChatPhoton AI** (`https://chatphoton.ai`) in production on **Vercel** backed by **Supabase PostgreSQL + Auth + Storage**, **Google Gemini**, and **Cloud OpenAI-Compatible Inference**.

---

## 1. Provision Supabase & Run Migrations (`001`–`003`)

1. Create a production project in [Supabase Dashboard](https://supabase.com/dashboard) in the region closest to your primary audience.
2. Open **SQL Editor → New Query** and execute the three migrations in exact order:
   1. [`supabase/migrations/001_initial_schema.sql`](../supabase/migrations/001_initial_schema.sql) — core `profiles`, `conversations`, `messages`, `user_preferences`, signup trigger (`handle_new_user`), and per-user Row Level Security (RLS).
   2. [`supabase/migrations/002_storage_and_phase5.sql`](../supabase/migrations/002_storage_and_phase5.sql) — `messages.metadata` JSONB column and private `chat-attachments` Storage bucket (10 MB cap, safe MIME allowlist, per-user folder RLS).
   3. [`supabase/migrations/003_monetization_and_quotas.sql`](../supabase/migrations/003_monetization_and_quotas.sql) — `profiles.plan` & `pro_expires_at` (with anti-self-upgrade trigger), `daily_usage`, `redeem_codes`, `redeem_redemptions`, and atomic `SECURITY DEFINER` RPCs (`consume_daily_quota`, `redeem_pro_code`).
3. Configure **Authentication → URL Configuration**:
   - **Site URL:** `https://chatphoton.ai` (or your Vercel production domain)
   - **Redirect URLs:**
     - `https://chatphoton.ai/auth/callback`
     - `https://chatphoton.ai/auth/callback**`
     - `https://chatphoton.ai/reset-password`
4. Configure custom SMTP under **Authentication → SMTP Settings** (e.g. Resend, Postmark, or SES) so signup verification and password reset emails deliver reliably at scale.

---

## 2. Configure Vercel Environment Variables

Import the Git repository into [Vercel](https://vercel.com/new) and add the following variables under **Project Settings → Environment Variables** (Production & Preview):

### Public Variables (Browser-Safe; Protected by Supabase RLS)
| Variable | Production Value |
| --- | --- |
| `NEXT_PUBLIC_APP_URL` | `https://chatphoton.ai` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `<supabase-anon-or-publishable-key>` |

### Server-Only Secrets (NEVER prefix with `NEXT_PUBLIC_`)
| Variable | Purpose |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Required for `/admin` analytics and generating/revoking `PHOTON-XXXX-XXXX` codes |
| `ADMIN_EMAILS` | Comma-separated verified admin emails allowed to access `/admin` & `/api/admin/*` (e.g. `founder@chatphoton.ai`) |
| `GEMINI_API_KEY` | Official Google Gemini API key powering `gemini-2.5-flash`, `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-2.5-pro`, and `gemini-3.1-pro-preview` |
| `OPENAI_COMPAT_BASE_URL` | HTTPS endpoint for cloud OpenAI-compatible inference (e.g. `https://openrouter.ai/api/v1` or `https://api.featherless.ai/v1`) |
| `OPENAI_COMPAT_API_KEY` | Server API key for your OpenAI-compatible cloud provider |

### Optional Cloud Model ID Overrides
Leave blank to use built-in defaults, or set custom upstream provider model slugs without changing code:
- `CLOUD_MODEL_QWEN_3B` (default: `qwen/qwen-2.5-3b-instruct`)
- `CLOUD_MODEL_QWEN_3B_UNCENSORED` (default: `huihui-ai/qwen2.5-3b-instruct-abliterated`)
- `CLOUD_MODEL_DOLPHIN_12B` (default: `cognitivecomputations/dolphin-2.9.3-mistral-nemo-12b`)

---

## 3. Upstream API Spending Limits & Cost Guardrails

Before announcing publicly on social channels, lock hard spending caps on your upstream AI billing accounts:

1. **Google Cloud / AI Studio Billing:**
   - Set monthly budget alerts (50%, 80%, 100%) and per-minute quota ceilings in Google Cloud Console for the Generative Language API.
2. **OpenRouter / Featherless / RunPod API Keys:**
   - Issue a dedicated production API key with a **hard USD credit cap** (e.g. `$25` / `$50` auto-top-up disabled initially) so unexpected traffic spikes can never exceed your budget.
3. **Built-In Application Defenses (Active Automatically):**
   - Atomic UTC daily quotas: **Free** (`10` fast/day, `0` Pro/day) and **Pro** (`120` fast/day + `35` Pro/day).
   - Smart context trimming (`src/lib/ai/context-trimmer.ts`): caps history to `10` turns (`24K` chars) on Free and `18` turns (`64K` chars) on Pro.
   - Sliding-window per-user burst rate limiting on `/api/chat`, `/api/billing/redeem`, `/api/attachments/upload`, and `/api/admin/*`.

---

## 4. Post-Deploy Verification Checklist

After Vercel finishes building and assigning your custom domain:

1. **Health Probe:** Open `https://chatphoton.ai/api/health` and confirm HTTP `200` with:
   ```json
   {
     "status": "ok",
     "services": {
       "supabaseConfigured": true,
       "geminiConfigured": true,
       "cloudModelsConfigured": true
     }
   }
   ```
2. **Security Headers:** Run `curl -I https://chatphoton.ai` and verify `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.
3. **SEO & Social Preview:**
   - Check `https://chatphoton.ai/robots.txt`, `https://chatphoton.ai/sitemap.xml`, and `https://chatphoton.ai/opengraph-image`.
   - Paste `https://chatphoton.ai` into Telegram, WhatsApp, or X to confirm the `1200x630` dark launch card renders cleanly.
4. **PWA Mobile Install:**
   - On Android Chrome or iOS Safari, choose **Add to Home Screen** and confirm standalone full-screen launch with the glowing ChatPhoton icon.
5. **Monetization End-to-End Test:**
   - Sign in with an email listed in `ADMIN_EMAILS`, open `/admin`, generate a 7-day `PHOTON-XXXX-XXXX` code, redeem it on `/pricing`, and send a test message on both `Gemini 2.5 Flash` and `Dolphin 2.9.3 12B Uncensored`.
