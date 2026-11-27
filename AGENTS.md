# ChatPhoton AI — Engineering & Architecture Specification

## Role & Standard
Act as a senior full-stack architect, UI/UX designer, AI engineer, database architect, and security engineer building **ChatPhoton AI** ("Your Intelligence. One Interface." — `chatphoton.ai`) — a production-grade, multi-model AI assistant web app for Desktop, Android, and iOS browsers.

## Tech Stack
- **Frontend:** Next.js (App Router, latest stable), React, TypeScript (strict), Tailwind CSS, shadcn/ui, Lucide icons.
- **Backend:** Next.js Route Handlers (server-side only for secrets & AI calls).
- **Database & Auth:** Supabase (PostgreSQL, Row Level Security, Supabase Auth).
- **AI Engine:** Google Gemini API (official SDK) via a clean `AIProvider` adapter architecture.
- **Deployment Target:** Vercel + Supabase hosted DB.

## Design Direction
- Premium commercial AI product aesthetic (NOT a generic admin dashboard).
- Deep charcoal dark theme default + light theme support; subtle violet and electric-blue accents.
- Minimal visual clutter, avoid excessive gradients, excessive glassmorphism, and unnecessary animations.
- Full responsive support for small Android screens (mobile drawer, safe areas) + full English & Arabic (RTL) support.

## Core Security & Quality Rules
1. Never expose API keys or secrets to the browser. Validate all environment variables server-side.
2. Never trust client-supplied `user_id`; always verify authenticated Supabase sessions on the server.
3. Enforce strict Supabase RLS, server-side input validation (Zod), API rate limiting, safe Markdown rendering (XSS-proof), and never execute uploaded files.
4. Never replace real functionality with mock data or leave buttons non-functional. If external credentials (Supabase/Gemini) are not yet populated in `.env.local`, build the real integration cleanly and document missing env vars.
5. Never invent model identifiers; keep models configurable and verified against official Google Gemini API docs.
6. **Environment Note:** Do not run the heavy browser subagent for visual verification (testing happens in the phone's Chrome browser). Verify via `tsc --noEmit`, `eslint`, unit/integration tests, and `npm run build`.

## Target Structure
`src/app/(auth)/`, `src/app/(dashboard)/`, `src/app/api/`, `src/components/{chat,sidebar,settings,ui}/`, `src/lib/{ai/providers,ai/types,supabase,security,validation}/`, `src/hooks/`, `src/types/`, `src/config/`, `supabase/migrations/`, `tests/`, `public/`.
