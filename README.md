# ChatPhoton AI

**Your Intelligence. One Interface.** · [chatphoton.ai](https://chatphoton.ai)

**ChatPhoton AI** is a production-grade, multi-model AI assistant web application built for Desktop, Android, and iOS browsers (installable PWA) with full English (`LTR`) and Arabic (`RTL`) support.

## Key Capabilities

- **Multi-Model Catalog:** Official Google Gemini (`2.5 Flash`, `3.8 Flash`, `3.5 Flash-Lite`, `2.5 Pro`, `3.1 Pro`) + Cloud OpenAI-Compatible models (`Qwen 2.5 3B`, `Qwen 2.5 3B Uncensored`, `Dolphin 2.9.3 12B Uncensored`).
- **Multimodal & Modular Tools:** Image/PDF/code attachments in private Supabase Storage, Google Search Grounding with citations, SSRF-hardened URL Reader, Precision Math Engine, World Clock, and JSON/Code Inspector.
- **Monetization & Fair-Use Engine:** Free (`10`/day) & Pro (`120` fast + `35` Pro/day) atomic PostgreSQL quotas, smart context window trimming, `PHOTON-XXXX-XXXX` activation codes (`/pricing`), and protected Admin Console (`/admin`).
- **PWA & Launch Ready:** Standalone mobile manifest, dynamic `1200x630` OpenGraph card, bilingual `/privacy` & `/terms`, `/api/health` readiness endpoint, and hardened HTTP security headers.

## Documentation

- **Database & Auth Setup:** [`docs/SUPABASE_SETUP.md`](./docs/SUPABASE_SETUP.md)
- **Production Launch Checklist:** [`docs/DEPLOYMENT_GUIDE.md`](./docs/DEPLOYMENT_GUIDE.md)

## Quick Start

```bash
cp .env.example .env.local
npm run dev
```

## Verification Suite

```bash
npm run typecheck
npm run lint
npm test
npm run build
```
