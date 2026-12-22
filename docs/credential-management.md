# Credential management

How this repository handles secrets so that the public source tree stays safe to
fork and read, while every deployment environment (local, Vercel, Supabase Edge,
GitHub Actions) still gets the values it needs.

The short rule: **no secret is ever committed, printed, or shipped to the
browser.** `.env.example` is a committed template of *names and placeholders*;
real values live only in ignored files or in a provider's secret store.

## 1. Credential classes

Each deployment copy belongs to one class. A provider-management token may also
be stored separately in CI when a workflow needs the same provider access.

| Class | Shipped to the browser? | Lives in | Examples |
| --- | --- | --- | --- |
| **Browser-safe** (`VITE_` prefix) | Yes — embedded in the JS bundle at build time | `.env` / `.env.local` and Vercel `plain` variables | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_AUTH_PROVIDER`, `VITE_TURN_URL`, `VITE_STUN_URL` |
| **Server-only runtime** | No — read only by `api/`, `server/` and Supabase Edge Functions | `.env.local` / Vercel (encrypted) / Supabase secrets / GitHub repo secrets | `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HASH_SECRET`, `ADMIN_SESSION_SECRET`, `RESEND_API_KEY`, `SUPABASE_DB_URL`, `VERCEL_TOKEN`, `GITHUB_DEPLOY_TOKEN`, `GITHUB_ENV_SYNC_TOKEN` |
| **Operator-only** | No — never part of any product runtime | `.env.local` or an exported shell variable, only while a manual script runs | `LIVE_SMOKE_*` |
| **Local-only** | No — unlocks a local encrypted store | `.env.local` or an exported shell variable | `CREDENTIAL_VAULT_KEY` |
| **CI secrets** | No — injected by the workflow runner | GitHub → Settings → Secrets and variables → Actions | `VERCEL_DEPLOY_HOOK_URL`, `VERCEL_TOKEN`, `SUPABASE_DB_URL`, `CREDENTIAL_VAULT_KEY` |

A browser-safe key is public by design (the Supabase anon/publishable key is
protected by row level security, not secrecy). A `service_role` / `sb_secret_`
key carries full database access and is **always** server-only. Never give a
server-only value a `VITE_` prefix — the bundle would embed it.

## 2. Required environment variables

The template with placeholders and per-line comments is
[`.env.example`](../.env.example). The table below covers the operator
credentials this document is responsible for.

| Variable | Class | Required for | Consequence if missing |
| --- | --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only | Admin operations, the email-code endpoint, the live smoke test, storage cleanup | The endpoint/admin actions fail closed; the smoke test refuses to run |
| `OTP_HASH_SECRET` | Server-only | Hashing signup/recovery codes (`server/auth/emailCode.js`, `supabase/functions/email-code`) and recovering them in the smoke test | The Edge Function fails closed rather than reusing another key; the mailbox-free smoke code path is unavailable |
| `LIVE_SMOKE_ENABLED` | Operator-only | Opting in to `npm run smoke:live` | The smoke flow stays inert (it is off unless set to `1`/`true`/`yes`/`on`) |
| `LIVE_SMOKE_EMAIL_BASE` / `LIVE_SMOKE_PASSWORD` | Operator-only | Creating the four throwaway accounts | The smoke flow refuses to run |
| `LIVE_SMOKE_MAILBOX_URL` *or* `OTP_HASH_SECRET` | Operator-only | Reading the four-digit codes back | With neither, the smoke flow refuses to run; with the mailbox alone it needs no service-role key |
| `CREDENTIAL_VAULT_KEY` | Local-only | Reading/writing the encrypted rotation vault | Rotation and rollback are refused |
| `ALERT_WEBHOOK_SECRET` | Server-only | Authenticating the operator-alert webhook (`api/alerts/webhook.js`) that the backup-staleness and call-delivery circuits POST to (carried in the webhook URL as `?token=…`) | The endpoint fails closed (503) and no alert is ever relayed to a human |
| `ALERT_EMAIL_TO` | Server-only | Recipient for the operator alerts relayed by `api/alerts/webhook.js` | Defaults to the verified Resend sender when empty |

Generate the HMAC/secret values with 32 random bytes:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 3. Where each credential is set

| Environment | Mechanism | Notes |
| --- | --- | --- |
| Local development | `.env.local` (gitignored) | Copy names from `.env.example`. The committed `.env` holds only public values and **empty** server secrets. |
| Vercel (Production) | `npm run vercel:env:sync` or the **Set up production** workflow | Server secrets are written as Vercel `sensitive` variables; browser-safe values as `plain`. The token is read from `VERCEL_TOKEN` and never written to a file. |
| Supabase Edge | `supabase secrets set OTP_HASH_SECRET=…` | Must equal the Vercel value so a code issued by one runtime verifies against the other. |
| GitHub Actions | Repository secrets | `VERCEL_DEPLOY_HOOK_URL`, `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID`, `SUPABASE_DB_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `RESEND_FROM`, `ADMIN_SESSION_SECRET`, `CREDENTIAL_VAULT_KEY`, `CALLING_ALERT_WEBHOOK_URL`. `BACKUP_MAX_AGE_DAYS` is a repository **variable** (used as `vars.BACKUP_MAX_AGE_DAYS`). |
| Live smoke test | `.env.local` or an exported shell variable | Operator-only. Never pushed to Vercel or baked into a build. |

`scripts/generate-runtime-env.js` merges local files into `.env.production` and
`.vercel-runtime-env.json`; only the keys in its allow-list are written, so
operator credentials (`LIVE_SMOKE_*`, `CREDENTIAL_VAULT_KEY`,
`VERCEL_TOKEN`, `GITHUB_DEPLOY_TOKEN`, `GITHUB_ENV_SYNC_TOKEN`) are not copied
into the generated application environment. The Admin deployment APIs require
their own server-side provider credentials set directly in Vercel.

### Admin database-variable sync

The Admin **Production deployment → Database variables (.env)** panel reports
only whether each allow-listed Supabase value is configured; it never reads
provider values back to the browser. Admins may enter replacement values or
sync configured values from the current server runtime. Blank fields are
unchanged. Values are written only to Vercel Production and/or the configured
GitHub repository; local `.env` files are not modified, and Vercel changes
require a new deployment before the running app uses them.

Vercel stores non-public database credentials as encrypted environment
variables. GitHub stores server credentials as Actions secrets, encrypting
them with the repository's LibSodium public key; browser-safe Supabase URLs and
keys use Actions variables. The GitHub token must have repository Actions
secrets/variables write access. Use `GITHUB_ENV_SYNC_TOKEN` for a dedicated
least-privilege token, or grant the existing `GITHUB_DEPLOY_TOKEN` the required
permissions. Set `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, and optional
`VERCEL_ORG_ID` directly in Vercel; these provider-management credentials are
not copied by the local environment sync script. The Admin panel displays
missing provider settings and reports
partial sync failures; successful writes cannot be rolled back from the panel
because providers do not reveal stored secret values.

Supabase Edge Functions receive the project URL, API keys, and database URL
from Supabase automatically. Its `SUPABASE_` prefix is reserved, so the panel
does not try to copy these values into Edge secrets; `SUPABASE_POOLER_URL` is
reported as unsupported there. Cloudflare is not a target of this panel.

## 4. Secret redaction

Nothing in this repo prints a secret value:

- `scripts/lib/credential-vault.js` exposes `fingerprint(value)` (a truncated
  SHA-256 digest) and `redact(value)` (`sha256:<digest> (len N)`), used by the
  rotation CLI's `--status` output. A log line stays comparable across runs
  without revealing a single character of the value.
- `scripts/live-smoke.mjs` exposes `redact(value)`, which returns at most the
  first eight characters plus an ellipsis. The smoke report records only provider
  status codes — never codes, tokens, passwords or full account ids.
- `scripts/verify-build-artifacts.mjs` fails the deploy job when the built bundle
  references `service_role` or contains the literal service-role value.

## 5. Rotation and rollback

Server-side credentials this project owns (`ADMIN_SESSION_SECRET`,
`OTP_HASH_SECRET`) are rotated through an encrypted vault:

- `scripts/lib/credential-vault.js` seals the store with AES-256-GCM under a key
  derived (scrypt) from `CREDENTIAL_VAULT_KEY`. The GCM tag doubles as tamper
  detection, so an edited store fails closed instead of yielding a corrupt value.
- `scripts/lib/credential-rotation.js` never writes an unvalidated value: it
  captures the previous value, validates the candidate, writes it, verifies the
  read-back, and **restores the previous value on any failure**. Success is
  recorded so a later `--rollback` has something to restore.
- `.nexus-credentials/` (the vault) and `.env.local` are gitignored, and
  `.vercelignore` excludes `.env*` so a CLI upload cannot carry them to a build
  container.

```sh
npm run credentials:status                 # what is recorded, what is due (redacted)
npm run credentials:rotate                 # dry run: generate + validate only
npm run credentials:rotate -- --apply      # rotate, persist to .env.local
npm run env:generate && npm run vercel:env:sync
```

`.github/workflows/credential-rotation.yml` runs the same plan monthly; it is a
no-op until `CREDENTIAL_VAULT_KEY` is set, so an unconfigured fork stays green.

## 6. Open-source distribution guidelines

When you fork or publish this repository:

1. **Keep the template placeless.** `.env.example` and the committed `.env`
   contain only names, placeholders and empty server secrets. `npm run env:validate`
   rejects placeholder values as real ones.
2. **Never commit values.** `.gitignore` ignores `.env`, `.env.*` (except
   `.env.example`), `.env*.local`, `.nexus-credentials/`, `*.pem`, `*.keystore`
   and `.demo-accounts.local.json`. If a real secret is ever committed, rotate it
   first, then rewrite history — deleting the file does not remove the value.
3. **Never prefix a server secret with `VITE_`.** The build embeds every `VITE_`
   variable into the browser bundle.
4. **Inject, don't inline.** CI and deploys read secrets from the provider's
   secret store (GitHub secrets, Vercel env, Supabase secrets), never from a
   tracked file.
5. **Leave operator credentials inert by default.** `LIVE_SMOKE_ENABLED` is
   empty in the template, so a fresh clone cannot accidentally run the
   state-changing smoke test.
6. **Verify before shipping.** Run the validation set in §7 after any change to
   credential handling.

Validation commands:

```sh
npm run lint        # ESLint + the four AGENTS.md rules
npm run env:validate
node --test "tests/*.test.mjs"
npm run build
node scripts/verify-build-artifacts.mjs
```

The credential contract is locked by tests: `tests/credentialManagement.test.mjs`
(template, redaction, gitignore, deploy-exclusion), `tests/credentialRotation.test.mjs`
(vault and rotation engine), `tests/supabaseEnv.test.mjs` (no hardcoded Supabase
values, service-role never the public key), and `tests/securityInvariants.test.mjs`
(server secrets stay empty in the committed `.env`).

## 7. The encrypted `.credentials` bundle

`.credentials` is a single sealed, machine-readable document that gathers **every
authentication credential and endpoint the app uses** — Supabase, the deployed
app's auth endpoints, the opt-in Centrifugo realtime transport, the Apple/Google
push credentials — plus the demo login/signup accounts and the smoke-test inputs.
It exists so any operator script (smoke, readiness, a future console) can resolve
`endpoint URL + client id + secret + account` from one place instead of scraping
six files.

- **Schema** is defined by `scripts/lib/credentials-store.js`. The tracked
  [`\.credentials.example`](../.credentials.example) documents it (illustrative
  placeholders only) and is the reference for a fork.
- **Build it** with `npm run credentials:init:write`. It reads only the
  environment (`.env` / `.env.local` / `.env.production` / `process.env`) and the
  gitignored `.demo-accounts.local.json`; it **never fabricates** a value.
- **Read it** with `npm run credentials:show` (every secret redacted —
  `…<last4> (len N)`).
- **Validate it** with `npm run credentials:validate` (format + completeness);
  add `-- --online` to probe the live endpoints and sign in a stored account.

### At-rest protection

| Control | How |
| --- | --- |
| Encryption | AES-256-GCM (scrypt-derived key), same envelope as the rotation vault. The GCM tag fails closed on tampering. |
| Key | `CREDENTIAL_VAULT_KEY` in the shell or the gitignored `.env.local`; never stored in the bundle, never committed. `init --write` mints one if absent. |
| File permissions | Windows: `icacls … /inheritance:r /grant:r <user>:F` (owner-only ACL). POSIX: mode `0600`. |
| Version control | `.gitignore` ignores `.credentials` and `.credentials.*` but keeps `!.credentials.example`. `.vercelignore` excludes `.env*`, so a CLI upload cannot carry it. |

### Structure and sources

Every key below is populated from the listed source. A value that is unset **or
still a template placeholder** is classified **pending**, never invented. The
`Gate` column names the readiness gate that consumes it (`smoke` =
`npm run smoke:live`; `calling` = `npm run readiness:calling`).

| Key (`path`) | Secret | Gate | Purpose · expected format | Source (env var) |
| --- | --- | --- | --- | --- |
| `project.supabaseUrl` | no | smoke | Supabase project base URL (`https://…supabase.co`) | `SUPABASE_URL` / `VITE_SUPABASE_URL` |
| `project.supabaseProjectRef` | no | — | Derived `xxx` from the URL | derived |
| `project.appBaseUrl` | no | — | Deployed app origin | `PRODUCTION_URL` / `LIVE_SMOKE_BASE_URL` / `LIVE_VERIFY_BASE_URL` (default `https://www.nexus-chat-world.com`) |
| `endpoints.supabaseAuth` / `…Rest` / `…Functions` | no | — | `<supabaseUrl>/auth/v1`, `/rest/v1`, `/functions/v1` | derived |
| `endpoints.emailCode` | no | — | Signup/verify/recovery API (`/api/auth/email-code`) | derived from `appBaseUrl` |
| `endpoints.realtimeToken` / `…Call` | no | — | Realtime signalling routes | derived from `appBaseUrl` |
| `endpoints.realtime` | no | calling | Deployed Centrifugo WebSocket URL (`wss://…`) | `VITE_REALTIME_URL` |
| `clientIdentifiers.supabaseAnonKey` | no* | smoke | Public anon / `sb_publishable_` key (RLS-protected) | `SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY` |
| `clientIdentifiers.supabasePublishableKey` | no* | — | Public publishable key | `VITE_SUPABASE_PUBLISHABLE_KEY` |
| `clientIdentifiers.apnsTeamId` / `…KeyId` | no | calling | 10-char Apple Team ID / Key ID | `APNS_TEAM_ID` / `APNS_KEY_ID` |
| `clientIdentifiers.apnsTopic` | no | calling | APNs topic = bundle id | `APNS_TOPIC` (default `com.nexus.chat.app`) |
| `clientIdentifiers.apnsEnvironment` | no | — | `production` / `development` | `APNS_ENV` (default `production`) |
| `clientIdentifiers.fcmProjectId` / `…ClientEmail` | no | calling | Firebase project id / service-account email | `FCM_PROJECT_ID` / `FCM_CLIENT_EMAIL` |
| `secrets.supabaseServiceRoleKey` | **yes** | smoke | Server-only DB admin key | `SUPABASE_SERVICE_ROLE_KEY` |
| `secrets.supabaseDbUrl` | **yes** | — | Postgres connection string | `SUPABASE_DB_URL` / `SUPABASE_POOLER_URL` |
| `secrets.otpHashSecret` | **yes** | smoke | ≥32-char HMAC key hashing signup/recovery codes | `OTP_HASH_SECRET` (fallback `ADMIN_SESSION_SECRET`) |
| `secrets.centrifugoTokenHmacSecret` | **yes** | calling | ≥32-byte (base64) shared secret for the token endpoint ↔ Centrifugo | `CENTRIFUGO_TOKEN_HMAC_SECRET` |
| `secrets.apnsPrivateKey` | **yes** | calling | Apple `.p8` (`-----BEGIN PRIVATE KEY-----`) | `APNS_PRIVATE_KEY` |
| `secrets.fcmPrivateKey` | **yes** | calling | Firebase service-account private key (PEM) | `FCM_PRIVATE_KEY` |
| `authFlows.*` | no | — | The five flows and their endpoints/required inputs | static contract |
| `smokeTest.emailBase` / `…password` | pw secret | smoke | Throwaway smoke account inputs | `LIVE_SMOKE_EMAIL_BASE` / `LIVE_SMOKE_PASSWORD` |
| `smokeTest.mailboxUrl` / `…mailboxToken` | tok secret | — | Optional mailbox to read codes (else codes are recovered via `otpHashSecret`) | `LIVE_SMOKE_MAILBOX_URL` / `LIVE_SMOKE_MAILBOX_TOKEN` |
| `accounts[]` | pw secret | — | Login/signup accounts (`email`, `password`, `nexusId`, `userId`, `emailConfirmed`) | `.demo-accounts.local.json` |

\* The anon/publishable keys are public by design; the store still redacts them in
`show` output because they are keys, not because they are secret.

### Validation and the readiness gate

`validateCredentials` classifies each entry as **present**, **pending** (unset /
placeholder — expected for provider-owned secrets) or **issue** (malformed — a
real problem), and reports both gates plus account usability:

```sh
npm run credentials:init            # dry run: build + print redacted
npm run credentials:init:write      # seal to .credentials (owner-only perms)
npm run credentials:show            # read back, redacted
npm run credentials:validate        # format + completeness
npm run credentials:validate -- --online   # + live endpoint & sign-in probes
```

**The bundle cannot by itself turn `readiness:calling` green.** Three required
checks — `config.operator_secrets`, `runtime.google_services`,
`network.realtime_url` — need **operator-owned** material that no script may
fabricate: a real Apple `.p8` + Team/Key ID, a Firebase service-account JSON plus
`android/app/google-services.json`, and a deployed `wss://` Centrifugo URL. The
store records them as *pending* and reports them; supplying the values (then
re-running `init --write`) is what clears those three checks. Everything the
repository owns — Supabase config, the OTP HMAC, the Centrifugo HMAC, the demo
accounts, every endpoint — is stored **present** and verified live.
