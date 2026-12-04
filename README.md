# Kanea

Track ECG prepaid electricity meters, forecast tiered GWCL water bills, and log every utility top-up in GH₵.

## Features

- **Prepaid Electricity Tracking**: Live remaining kWh estimate, days-left countdown, and purchase calculator using PURC residential tariffs or custom household rates.
- **Tiered Water Bill Forecasting**: Calculates current and projected GWCL bills band by band with payment cycle tracking.
- **Accounts & Guest Mode**: Sign up with email and password, sign in with Google, or continue as a guest and transfer your meters and purchase history later.
- **Alerts & PWA**: Configurable low-credit and due-bill reminders (in-app or SMS via Arkesel) plus offline-ready Progressive Web App support.

## Supabase Setup

This repository includes the full Supabase database schema, Row Level Security (RLS) policies, seed tariffs, and TypeScript backend integration:

- `supabase/setup.sql` — Complete all-in-one SQL script (schema, triggers, RLS, grants, and seed tariffs) for one-click execution in the Supabase SQL Editor
- `supabase/config.toml` — Supabase CLI project configuration
- `supabase/migrations/0001_initial_schema.sql` — Tables (`profiles`, `meters`, `readings`, `purchases`, `tariffs`, `alert_settings`, `notifications`), `auth.users` signup trigger, indexes, grants, and RLS policies
- `supabase/seed.sql` — Default Ghana PURC electricity and GWCL water benchmark tariff bands
- `src/lib/supabase.ts` & `src/db/supabase-repo.ts` — Supabase Auth and PostgreSQL repository adapter
- `src/db/store.ts` — Unified persistence layer (uses Supabase automatically when `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are set)

### 1. Apply the Database Schema & Seed Data

In your Supabase Dashboard **SQL Editor → New Query**, paste and run `supabase/setup.sql` (or run `supabase/migrations/0001_initial_schema.sql` followed by `supabase/seed.sql`).

Or via the Supabase CLI:

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` (already ignored by `.gitignore`) and fill in your Supabase keys:

```env
PORT=3000
SUPABASE_URL=https://<your-project-ref>.supabase.co
SUPABASE_ANON_KEY=<your-publishable-or-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<your-secret-or-service-role-key>
```

Never commit `.env` or expose `SUPABASE_SERVICE_ROLE_KEY` in client code.

## Running Locally

```bash
npm install
npm run build
npm start
```

The app runs on `http://localhost:3000`.

## Pushing to GitHub

```bash
git init
git add .
git commit -m "Add Supabase schema, backend integration, and auth"
git branch -M main
git remote add origin https://github.com/fred40-coder/Kanea.git
git push -u origin main
```

## Deploying to Vercel

1. Push the latest files (including `vercel.json`, `api/index.ts`, and `scripts/build-public.mjs`) to your GitHub `main` branch.
2. In Vercel **Project Settings → Environment Variables**, add:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `JWT_SECRET` (any random 32+ character string so sessions stay valid across serverless instances)
3. In **Build & Development Settings**, keep Framework Preset as **Other** (or let `vercel.json` handle `buildCommand: "npm run build"` and `outputDirectory: "public"`).
4. If using Google sign-in on your Vercel domain, add your `*.vercel.app` (or custom) domain under **Firebase Console → Authentication → Settings → Authorized domains**.