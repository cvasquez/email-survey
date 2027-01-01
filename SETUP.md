# Setup Instructions

## 1. Create Supabase Project

1. Go to [https://supabase.com/dashboard](https://supabase.com/dashboard)
2. Click "New Project"
3. Fill in project details:
   - Name: "email-survey" (or your preferred name)
   - Database Password: (choose a strong password)
   - Region: (select closest to you)
4. Click "Create new project" and wait for it to initialize

## 2. Run Database Schema

1. In your Supabase project dashboard, click "SQL Editor" in the left sidebar
2. Click "New query"
3. Copy the contents of [supabase-schema.sql](supabase-schema.sql) and paste into the query editor
4. Click "Run" to execute the schema
5. Verify tables were created:
   - Go to "Table Editor" in left sidebar
   - You should see `surveys` and `responses` tables

## 3. Get Your Supabase Credentials

1. In your Supabase project dashboard, click "Settings" (gear icon in left sidebar)
2. Click "API" under Project Settings
3. You'll need these values:
   - **Project URL** (under "Project URL")
   - **anon public** key (under "Project API keys")
   - **service_role** key (under "Project API keys" - keep this secret!)

## 4. Configure Environment Variables

1. Copy [.env.example](.env.example) to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```

2. Edit `.env.local` and fill in your Supabase credentials:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=your-project-url-here
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key-here
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here
   NEXT_PUBLIC_APP_URL=http://localhost:3000
   ```

## 5. Run the Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## 6. Test the Setup

1. Click "Sign Up" and create an account
2. Log in with your credentials
3. You should be redirected to the dashboard
4. Try creating a survey

## 7. Referral Tracking

Existing installs: run [migrations/003-add-referrals.sql](migrations/003-add-referrals.sql), [migrations/004-add-referral-sync-runs.sql](migrations/004-add-referral-sync-runs.sql), [migrations/005-add-referrer-email.sql](migrations/005-add-referrer-email.sql) and [migrations/008-add-share-links.sql](migrations/008-add-share-links.sql) in the Supabase SQL Editor. New installs get these tables from `supabase-schema.sql`. To tag people who made a referral before the `first-referral` tag was added, run [migrations/009-tag-past-referrers.sql](migrations/009-tag-past-referrers.sql) after deploying.

That's all you need for "Another email provider" programs. For AWeber programs:

1. Create a developer account at [labs.aweber.com](https://labs.aweber.com) and create an app (a confidential one, so it has a client secret).
2. Set its OAuth redirect URL to `https://yourdomain.com/api/aweber/callback`. It must match `NEXT_PUBLIC_APP_URL` exactly.
3. Set `AWEBER_CLIENT_ID`, `AWEBER_CLIENT_SECRET` and `CRON_SECRET` (any long random string), then redeploy.
4. In Backtalk, go to Referrals → New program → AWeber → Connect AWeber.

`vercel.json` syncs AWeber programs once a day, the most Vercel's Hobby plan allows. On Pro you can change the schedule to run more often.

## Next Steps

- Configure your domain in Vercel when ready to deploy
- Update `NEXT_PUBLIC_APP_URL` to your production URL
- Set up AWeber integration by using the hash_md5 personalization variable in your email links
