# CloudVault

A Vite and React file manager with Supabase Auth, PostgreSQL and private Storage.
Adapted from [ZAKEER7725/CloudVault](https://github.com/ZAKEER7725/CloudVault/tree/83de0ddb5a77fa1775ba4c7401dbbf692d74f8a4).
The Express and MongoDB backend is replaced. Existing users and uploads are not imported.

## Setup

1. Use a dedicated Supabase project. Apply [the migration](supabase/migrations/20261213122428_cloudvault.sql) once with Supabase migrations or the SQL Editor. In Vercel set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for production. The production project already has this migration.
2. In Supabase Auth, set Site URL to the production origin and allow the appropriate local development redirect if needed. Keep email verification enabled.
3. Deploy with the Vite preset from the repository root. Leave database URLs and all elevated credentials server-side. Without a project URL and public key, the landing page works and account forms stay disabled.
4. Create two accounts. Upload a file as the first, confirm it downloads intact, then sign in as the second and verify the list is empty. Delete the file as the first account.

## Development

Use Node.js 22.13+ or 24 and npm. Copy .env.example to .env.local and enter only the public URL and publishable key for the development project. Run the migration manually on that project first.

- `npm ci` installs dependencies.
- `npm run dev` starts Vite.
- `npm test` exercises Postgres policies against an isolated PGlite fixture, checks filename handling and verifies browser configuration filtering.
- `npm run build` runs tests and builds dist.

Files upload directly to the private cloudvault bucket. Supabase maintains the database records in storage.objects. Each user's folder is their Auth UUID. Object keys include a random UUID and the encoded filename. The file size limit is 50 MiB and the account quota is 500 MiB. Use a dedicated project without other permissive storage policies.
