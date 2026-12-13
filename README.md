# CloudVault

A Vite and React file manager with Supabase Auth, PostgreSQL and private Storage.
Adapted from [ZAKEER7725/CloudVault](https://github.com/ZAKEER7725/CloudVault/tree/83de0ddb5a77fa1775ba4c7401dbbf692d74f8a4).
The Express and MongoDB backend is replaced. Existing users and uploads are not imported.

## Setup

1. Use a dedicated Supabase project. Apply [all migrations](supabase/migrations) in filename order with Supabase migrations or the SQL Editor. In Vercel set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for production. The production project already has all migrations.
2. In Supabase Auth, set Site URL to the production origin and allow the appropriate local development redirect if needed. Keep email verification enabled.
3. Deploy with the Vite preset from the repository root. Leave database URLs and all elevated credentials server-side. Without a project URL and public key, the landing page works and account forms stay disabled.
4. Create two accounts. Upload a file as the first, confirm it downloads intact, then sign in as the second and verify the list is empty. Delete the file as the first account.

## Development

Use Node.js 22.13+ or 24 and npm. Copy .env.example to .env.local and enter only the public URL and publishable key for the development project. Run the migrations manually on that project first.

- `npm ci` installs dependencies.
- `npm run dev` starts Vite.
- `npm test` exercises Postgres policies against an isolated PGlite fixture, checks filename handling and verifies browser configuration filtering.
- `npm run build` runs tests and builds dist.

Files upload directly to the private cloudvault bucket. Supabase maintains the database records in storage.objects. Each user's folder is their Auth UUID. Object keys include a random UUID and the encoded filename. The file size limit is 50 MiB and the account quota is 500 MiB. Use a dedicated project without other permissive storage policies.

## Randomized idle checks

Supabase Cron runs `cloudvault-idle-health` every ten minutes, even with all browsers closed. After 24 hours without reported activity, it draws a random count from 7 through 15 for the next 24 hours. Each consecutive idle day gets a new draw. App activity suppresses the remaining requests and restarts the 24-hour wait.

The scheduler divides each idle day into roughly equal blocks and randomly selects one ten-minute slot inside each block. Scheduled times are at least 30 minutes apart and exclude the previous idle day's times. Each slot queues at most one read-only GET through pg_net. A failed request counts as an attempt and missed slots are skipped to avoid sending a burst after downtime.

Signed-in sessions report sign-in, token refresh, file listing, upload, download and deletion on a best-effort basis. Only a shared timestamp is stored. A visit to the static landing page does not reset the clock. The read-only health request checks for the three CloudVault Storage policies without accessing file contents.

For a new Supabase project, run the following once in the SQL editor after applying migrations. Substitute your project reference and **publishable** key. Never use a secret or service-role key. The production instance is already configured.

```sql
insert into cloudvault_private.health (project_ref, publishable_key)
values ('YOUR_PROJECT_REF', 'YOUR_PUBLISHABLE_KEY')
on conflict (singleton) do update
set project_ref = excluded.project_ref, publishable_key = excluded.publishable_key;
```

Inspect the last attempt, last successful policy check and most recent schedule in the SQL editor. The next Cron run collects the asynchronous result. A null status indicates a pending or absent attempt. Zero indicates no HTTP status was received.

```sql
select last_activity, last_attempt, last_status, last_success,
       window_start, cardinality(scheduled_checks) as planned, scheduled_checks
from cloudvault_private.health;
```

Toggle the job in Supabase Dashboard under Integrations → Cron. [Supabase's Free plan](https://supabase.com/docs/guides/platform/free-project-pausing) measures activity over a week. These checks cannot guarantee continued service or wake a paused project.
