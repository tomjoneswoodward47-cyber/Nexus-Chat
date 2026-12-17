# Nexus Chat

A privacy-first real-time chat app.

## Stack

- React + Vite front end with Tailwind CSS
- Supabase for database, auth, realtime chat transport, and file storage
- Resend for transactional and OTP email delivery
- Vercel serverless functions under `api/` plus Cloudflare/Wrangler for deploys

## Authentication setup

Supabase handles account credentials and password recovery. Signup, sign-in, and recovery
use native server-issued 4-digit email codes with HMAC-only code storage. Follow
[the Supabase Auth and Resend setup guide](docs/supabase-auth-setup.md) before deploying
the auth migration.

## Credential management

No secret is committed or shipped to the browser. Copy variable names from
[`.env.example`](.env.example) into the gitignored `.env.local`; real values live only
there or in a provider's secret store. See
[the credential management guide](docs/credential-management.md) for the credential
classes, where each value is set, the redaction rules, and the open-source distribution
guidelines.

`LIVE_SMOKE_*` and `CREDENTIAL_VAULT_KEY` are operator/local-only and never enter the
product runtime. The Admin deployment APIs use `VERCEL_TOKEN` and GitHub provider tokens
as server-only credentials; set them directly in Vercel, never with a `VITE_` prefix.
The local Vercel sync script reads its token from the shell or `.env.local` but does not
copy it into the generated application environment. The opt-in live smoke test stays
inert until `LIVE_SMOKE_ENABLED` is truthy, and it refuses to run when
`LIVE_SMOKE_EMAIL_BASE`, `LIVE_SMOKE_PASSWORD`, a code source
(`LIVE_SMOKE_MAILBOX_URL` or `OTP_HASH_SECRET`) or the Supabase credentials are missing.

## Validation

```sh
npm run lint
node --test tests/*.test.mjs
npm run build
npm run verify:live
npm run audit:responsive
```

Additional focused suites cover notifications, E2EE, face detection, live credentials,
storage, schema, identity review, and chat performance.

## Vercel environment variables

Keep `VITE_AUTH_PROVIDER=supabase` unless the Appwrite identity-link migration
and all required Appwrite server/client environment values are ready. Routine
production deploys are automated (see "Automated continuous deployment" below);
the GitHub Actions production setup workflow is only for the one-off task of
(changing) Vercel environment values and also uses the `VERCEL_DEPLOY_HOOK_URL`
secret to trigger a production build afterwards.

The Vercel sync command uploads application environment values to the Production target, encrypts private API credentials, and removes obsolete public-secret variables. It requires a Vercel access token and project ID; the token is read from `VERCEL_TOKEN` and is never written to project files or printed. Builds and browser-facing code do not execute schema changes. Database changes live in versioned files under `supabase/migrations/` and run only through an explicit operator-invoked migration command using a local `SUPABASE_DB_URL`. The highly privileged URL is also required by the admin database schema and maintenance APIs; it can be synced by itself with `npm run vercel:env:sync -- --target production --confirm-production --only SUPABASE_DB_URL`. It is stored as an encrypted, server-only Vercel variable, never exposed to browser code.

1. In Vercel, open your account or team settings, select **Tokens**, and create a new token scoped to the team that owns this project. Set an expiration appropriate for your deployment workflow.
2. Find the project ID in the project's **Settings > General** page. For a team project, also find the team ID.
3. Put the deployment values in `.env.local` using the server-only names from `.env.example`. Never use `VITE_` for the Appwrite API key or admin password.
4. In PowerShell, set the project identifiers and enter a fresh token using a secure prompt. This keeps the token out of command history and does not echo it:

```powershell
$env:VERCEL_PROJECT_ID = "prj_your_project_id"
$env:VERCEL_TEAM_ID = "team_your_team_id" # omit for a personal project
$secureToken = Read-Host "Vercel token" -AsSecureString
$tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try {
    $env:VERCEL_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
}
try {
    npm run vercel:env:dry
    if ($LASTEXITCODE -ne 0) { throw "Vercel environment dry run failed; do not sync yet." }
    $confirmation = Read-Host 'Review the dry-run output. Type SYNC to update Vercel Production variables'
    if ($confirmation -ceq 'SYNC') {
        npm run vercel:env:sync
        if ($LASTEXITCODE -ne 0) { throw "Vercel environment sync failed." }
    } else {
        Write-Output 'Sync cancelled; no Vercel changes were made.'
    }
} finally {
    Remove-Item Env:VERCEL_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:VERCEL_PROJECT_ID -ErrorAction SilentlyContinue
    Remove-Item Env:VERCEL_TEAM_ID -ErrorAction SilentlyContinue
}
```

The dry run reports missing variable names only. The sync command updates existing Production-only variables, creates missing ones, then removes the legacy public secret variables. It fails rather than changing variables currently shared with Preview or Development, so adjust those target scopes in Vercel first if prompted.

## Automated continuous deployment

Production is deployed automatically. `.github/workflows/deploy-production.yml`
runs on every push to `main` (and on manual dispatch). It has two jobs:

1. **validate** — the pre-deployment gate. It installs dependencies, runs
   `npm run lint` (ESLint plus the four AGENTS.md project rules), the full test
   suite (`node --test "tests/*.test.mjs"`), `npm run env:validate`, `npm run build`,
   then `node scripts/verify-build-artifacts.mjs`, which confirms the `dist/` output
   is complete (entry HTML, hashed JS/CSS bundles, the injected Supabase target) and
   that no server secret leaked into the browser bundle. The build is uploaded as a
   14-day audit artifact.
2. **deploy** — runs only after `validate` succeeds (`needs: validate`). It runs
   `node scripts/trigger-production-deploy.mjs`, which records the currently-live
   production deployment as the rollback target, triggers the Vercel Production
   deploy hook, polls the Vercel API until the deployment for the pushed commit is
   `READY`, and rolls production back to the recorded deployment if the new build
   fails or times out. It writes a GitHub step summary and exits non-zero on failure.

No manual promotion step is required: a green push to `main` reaches production on
its own. The deploy job never runs unless every gate in `validate` passes, so the
security guardrails (least-privilege `contents: read` permissions, the project-rule
lint, and the `.vercelignore` exclusions) stay in force. A `concurrency` group with
`cancel-in-progress: false` queues deploys so two builds never race for the
production alias.

Vercel's own Git integration is disabled for `main`
(`git.deploymentEnabled.main` in `vercel.json`), so a push can no longer deploy
straight to production and skip the gate. The Production deploy hook is the only
way a commit reaches production, and it fires only from the `deploy` job after
`validate` succeeds.

Required repository secrets (Settings → Secrets and variables → Actions):

- `VERCEL_DEPLOY_HOOK_URL` — Vercel Production deploy hook for `main`. When unset,
  the deploy step is skipped with a notice so an unconfigured fork stays green.
- `VERCEL_TOKEN` — Vercel API token used to verify and roll back deployments; a
  server-side copy also powers the Admin deployment and environment controls.
- `VERCEL_PROJECT_ID` — Vercel project id.
- `VERCEL_ORG_ID` — Vercel team/org id (omit for a personal project).

Optional repository variables (browser-safe build input): `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY`.

## Safe Production deploy

Routine deploys are automated (see above); this interactive runner remains for
manual or recovery deploys. Vercel deploys the app and the `api/` serverless
functions; Supabase remains the database host. After the Vercel project is linked
and its Production environment variables are configured, use the Windows
PowerShell runner:

```powershell
.\scripts\deploy-production.ps1 -Plan
.\scripts\deploy-production.ps1
```

The runner checks for a clean worktree, excludes `.env*` from the Vercel upload,
runs lint and tests, then deploys using the environment variables already stored
in Vercel. It does not sync or print environment values.
It requires the Vercel CLI to be installed, authenticated, and linked to the
intended project. For migrations, install and authenticate Supabase CLI v3 as
well; the runner uses the explicitly supplied remote project ref.

For an existing Supabase project, opt in to pending, versioned migrations with
an explicit project ref:

```powershell
.\scripts\deploy-production.ps1 -SupabaseProjectRef "your-project-ref" -ApplyMigrations
```

The runner shows `supabase db push --dry-run` first, requires confirmation of a
current backup and the target project ref, applies only the migrations recorded
as pending by Supabase CLI, then checks the remote migration plan again before
deploying. It never applies `docs/supabase-schema.sql` to an existing database.
Review the migration plan and take a recoverable backup before confirming.

## Development

You need Node.js and npm.

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
