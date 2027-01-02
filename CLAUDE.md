# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # Start dev server at localhost:3000
npm run build        # Production build (also catches type errors)
npm run lint         # ESLint
npm start            # Start production server
```

No test framework is configured. Testing is manual (see [TESTING.md](TESTING.md)). Setup instructions in [SETUP.md](SETUP.md).

## Architecture

**Backtalk** — one-click email survey tool for embedding click-tracked surveys in email campaigns (primarily AWeber). Recipients click a pre-answered link in an email, optionally add a comment, and the response is recorded.

### Tech Stack

Next.js 15 (App Router) + TypeScript + Tailwind CSS + Supabase (PostgreSQL, Auth, RLS).

### Route Layout

- **`/s/[surveyId]`** — Public survey response form (no auth, light-themed). The server loads the survey so the form shows at once. Two-step flow: the browser POSTs the clicked answer in the background, then user can optionally PATCH with comment/name.
- **`/dashboard`** — Protected survey list with response counts (excludes bots).
- **`/surveys/new`** — Create survey form.
- **`/surveys/[id]/responses`** — Analytics dashboard with charts, geo map, filtering, inline title editing, CSV/PNG export.
- **`/referrals`, `/referrals/new`, `/referrals/[id]`** — Referral programs: setup snippets, leaderboard, CSV export.
- **`/r/[linkId]/me?id=`** — Public hub where a subscriber gets their share link (light-themed). The server only reads; the browser creates missing links, so email scanners don't. **`/r/[shareCode]`** logs a click and redirects to the program's signup page with `?ref=`.
- **`/settings/account`, `/settings/team`** — User and team management.
- **`/login`, `/signup`, `/forgot-password`, `/resend-verification`, `/auth/confirm`** — Auth flows.

### Design System

Dark-first UI (Linear/Vercel aesthetic) with Inter font. Color tokens as CSS variables in [app/globals.css](app/globals.css):
- **Backgrounds**: page `#0A0A0A`, surface `#141414`, elevated `#1A1A1A`
- **Borders**: subtle `#262626`, emphasis `#333333`
- **Text**: primary `#EDEDED`, secondary `#A1A1A1`, muted `#666666`
- **Semantic**: accent `#3B82F6`, success `#22C55E`, error `#EF4444`, warning `#EAB308`

No shadows — use borders and subtle background differences. The public survey form (`/s/[surveyId]`) is the exception: it uses a light/white theme since email recipients land there directly.

### Middleware

[middleware.ts](middleware.ts) protects `/dashboard`, `/surveys/*`, `/referrals/*`, `/settings/*` routes and redirects authenticated users away from auth pages.

### Multi-Tenant Organization Model

Surveys belong to organizations, not individual users. `ensureOrg()` in [lib/org.ts](lib/org.ts) is called in all protected API routes to resolve the current org context. It:
- Reads org ID from an `org-id` cookie
- Falls back to the user's first org membership
- Auto-creates a default org if none exists

Pending invites are returned by GET `/api/organizations` and accepted or declined in the app shell through `/api/invites/[id]`. Never add someone to an org without their consent.

### Supabase Client Variants

Three clients in `lib/supabase/`, each for a different context:
- **`server.ts`** — SSR client using request cookies (respects RLS). Use in Server Components and API routes for authenticated queries.
- **`admin.ts`** — Service role client (bypasses RLS). Only for server-side operations that need to skip RLS: response insertion from public form, org membership checks that would cause RLS recursion, bot detection updates.
- **`client.ts`** — Browser client. Used in Client Components.

### Bot Detection

[lib/bot-detection.ts](lib/bot-detection.ts) flags suspected bot responses using user-agent pattern matching (30+ patterns), missing/short user agents, and cross-survey IP scanning detection. Adding a comment clears the bot flag (proves real engagement).

### Response Deduplication

POST `/api/responses` deduplicates by `hash_md5` (AWeber subscriber hash) if present, otherwise by IP address within a 24-hour window. A real user submission can replace an existing bot-flagged response.

### Referral Tracking

Clicks are counted by the `/r/[shareCode]` redirect. Links straight to an AWeber program's signup page aren't counted: AWeber landing pages reject inline scripts that name other hosts, so the signup snippet must not call Backtalk. GET `/api/referrals/visit` can count such visits (skipping repeats within 30 minutes) from pages that allow it, but no snippet uses it.

Programs have a `provider`:
- **`pixel`** (any ESP) — the thank-you page snippet calls GET `/api/referrals/convert`.
- **`aweber`** — [lib/referral-sync.ts](lib/referral-sync.ts) reads new subscribers' ref custom field and writes each referrer's total to a count custom field, tagging them `first-referral` the first time. It also gives every subscriber a share code in a third field, so emails can link straight to the signup page with `?ref=`. The signup snippet creates codes for new subscribers, and the sync registers them (`referrers.share_code`, or `signup_code` if they already had one). Runs daily from `vercel.json` or via "Sync now", and is resumable (`sync_state`). Each sync is logged in `referral_sync_runs`. The convert endpoint rejects these programs.

Subscriber IDs are ESP IDs or md5 email hashes; raw emails are hashed before storage. The exception is `referrers.email`, which the AWeber sync fills in for the dashboard. Counts on `referrers` are maintained by a DB trigger on `referral_events`. [lib/aweber.ts](lib/aweber.ts) always sends all custom fields back when updating one, since AWeber may clear omitted ones.

### API Patterns

- **Error responses**: Always `{ error: string }` with appropriate HTTP status codes.
- **Public routes** (POST `/api/responses`, the `/s/[surveyId]` page): Use `createAdminClient()`. RLS gives the public (anon) role no access to any table; keep it that way.
- **Protected routes**: Call `ensureOrg()` first; catch blocks check `error.message === 'Unauthorized'` and return 401.
- **IP detection**: `x-forwarded-for` (first entry) with `x-real-ip` fallback.

### Database Schema

Defined in [supabase-schema.sql](supabase-schema.sql). Key tables: `organizations`, `organization_members`, `organization_invites`, `surveys`, `responses`, `referral_programs`, `referrers`, `referral_events`, `referral_sync_runs`, `aweber_connections` (service role only). All tables use RLS. Migrations in `migrations/` directory.

### Environment Variables

Defined in `.env.local` (see `.env.example`):
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase anon/public key
- `SUPABASE_SERVICE_ROLE_KEY` — Service role key (server-only, never expose)
- `NEXT_PUBLIC_APP_URL` — App base URL for links
- `AWEBER_CLIENT_ID`, `AWEBER_CLIENT_SECRET` — AWeber OAuth app (optional, server-only)
- `CRON_SECRET` — Bearer token for `/api/cron/*`

### Path Alias

`@/*` maps to the project root (configured in tsconfig.json).
