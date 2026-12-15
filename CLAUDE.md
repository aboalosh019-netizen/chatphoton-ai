# ChatPhoton AI — Engineering & Safety Guide

## Stack, Termux Environment & Commands
- Next.js 16 (App Router, webpack), React 19, TypeScript, Supabase, Vitest.
- Keep `--webpack` in `package.json` scripts and DO NOT remove `@next/swc-wasm-nodejs` or `@img/sharp-wasm32` (required for local Termux ARM64 builds).
- Verification commands: `npm run lint`, `npm run typecheck`, `npm test` (baseline: 18 files, 184 tests), `npm run build`.

## Git & Deployment Policy
- Active branch: `ui-polish` (verified baseline tagged `v1-quota-reservations` at `55102c1`).
- Never merge into or push to `main` (Netlify deployment credits are paused; changes are batched on `ui-polish`).
- Keep changes small and scoped to one task/fix per session.

## Supabase Database Invariants (Migrations 001–006 Applied in Production)
- Never edit applied migrations (`001`–`006`). `007_pro_trial.sql` (idempotent; documents live `public.pro_trial_claims` and hardens `consume_pro_trial_message` with `search_path = ''`, `service_role`-only) is added but must be applied to production; it is not yet applied. Any further SQL change must be added as `008_*.sql`.
- `public.pro_trial_claims` and `consume_pro_trial_message` MUST remain `service_role`-only (called only via the service-role client in `src/lib/trialGuard.ts`), with zero `anon`/`authenticated` RLS policies or grants.
- `public.consume_daily_quota` MUST keep `grant execute ... to authenticated, service_role;` because `src/app/api/chat/route.ts` calls `consumeUserDailyQuota` with the user-scoped `supabase` client.
- `public.quota_reservations` and `reserve_daily_quota` / `commit_quota_reservation` / `release_quota_reservation` MUST remain `service_role`-only with zero `anon`/`authenticated` RLS policies or grants.
- Preserve the 4-level lock order across quota RPCs (`advisory lock` -> `profiles` -> `daily_usage` -> `quota_reservations ORDER BY id ASC`).

## Working Rules & Cost Control
- Inspect only files relevant to the requested task; avoid scanning the entire repo unnecessarily.
- Present a short plan before modifying multi-file flows, auth, quotas, streaming locks, or SQL.
- Preserve Arabic/English UI strings in `src/config/i18n.ts` and prevent duplicate bilingual model responses.
- Always reply concisely in English only to minimize token usage.
