# CloudVault

A Vite and React file manager with Supabase Auth, PostgreSQL and private Storage.
Adapted from [ZAKEER7725/CloudVault](https://github.com/ZAKEER7725/CloudVault/tree/83de0ddb5a77fa1775ba4c7401dbbf692d74f8a4).
The Express and MongoDB backend is replaced. Existing users and uploads are not imported.

## Setup

1. Use a dedicated Supabase project. Apply [both migrations](supabase/migrations) in filename order with Supabase migrations or the SQL Editor. In Vercel set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for production. The production project already has both migrations.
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

## Daily idle check

Supabase Cron runs `cloudvault-idle-health` every ten minutes, even with all browsers closed. It queues one HTTP GET through pg_net only when both the last reported activity and the last attempt are at least 24 hours old. The next check runs within ten minutes of that threshold under normal conditions. An unsuccessful attempt also waits 24 hours before retrying.

Signed-in sessions report sign-in, token refresh, file listing, upload, download and deletion on a best-effort basis. Only a shared timestamp is stored. A visit to the static landing page does not reset the clock. The read-only health request checks for the three CloudVault Storage policies without accessing file contents.

For a new Supabase project, run the following once in the SQL editor after applying migrations. Substitute your project reference and **publishable** key. Never use a secret or service-role key. The production instance is already configured.

```sql
insert into cloudvault_private.health (project_ref, publishable_key)
values ('YOUR_PROJECT_REF', 'YOUR_PUBLISHABLE_KEY')
on conflict (singleton) do update
set project_ref = excluded.project_ref, publishable_key = excluded.publishable_key;
```

Inspect the last attempt and last successful policy check in the SQL editor. The next Cron run collects the asynchronous result. A null status indicates a pending or absent attempt. Zero indicates no HTTP status was received.

```sql
select last_activity, last_attempt, last_status, last_success
from cloudvault_private.health;
```

Toggle the job in Supabase Dashboard under Integrations → Cron. [Supabase's Free plan](https://supabase.com/docs/guides/platform/free-project-pausing) measures activity over a week. One daily check cannot guarantee continued service or wake a paused project.
