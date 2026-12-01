# Supabase migrations

- Add each schema change as a new `YYYYMMDDHHMMSS_description.sql` file in this directory.
- Never rewrite a migration after it has been applied. `npm run db:setup` stores and checks SHA-256 checksums in `public.nexus_schema_migrations`; Supabase CLI-managed projects track applied versions in `supabase_migrations.schema_migrations`.
- Retire a migration only when every object it creates is re-created by a later file. The superseded `20261006000000_initial_nexus_schema.sql` (profiles-based design) and `20261006010000_authenticated_member_lookup.sql` were retired on 2026-10-17; do not re-add them.
- For an existing Supabase CLI-managed project, use `scripts/deploy-production.ps1 -SupabaseProjectRef <ref> -ApplyMigrations`. It reviews `supabase db push --dry-run`, targets that explicit remote project, and applies only migrations absent from `supabase_migrations.schema_migrations` after backup and operator confirmation.
- `npm run db:setup` is a separate runner that tracks `public.nexus_schema_migrations`; do not mix it with a project whose history is tracked by Supabase CLI.
- The canonical `docs/supabase-schema.sql` is for initializing a fresh, empty project only. Never use it to overwrite an existing project's schema.
- Build validation and browser code must not execute SQL. Do not upload `SUPABASE_DB_URL` to Vercel or expose it through a `VITE_` variable.
- Review every pending migration before applying; use a new forward migration for corrections. Back up production data before migrations that can modify or remove existing objects.
