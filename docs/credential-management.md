# Credential management

How this repository handles secrets so that the public source tree stays safe to
fork and read, while every deployment environment (local, Vercel, Supabase Edge,
GitHub Actions) still gets the values it needs.

The short rule: **no secret is ever committed, printed, or shipped to the
browser.** `.env.example` is a committed template of *names and placeholders*;
real values live only in ignored files or in a provider's secret store.

## 1. Credential classes

Every variable belongs to exactly one class. The class decides where the value
lives and which guard protects it.

| Class | Shipped to the browser? | Lives in | Examples |
| --- | --- | --- | --- |
| **Browser-safe** (`VITE_` prefix) | Yes — embedded in the JS bundle at build time | `.env` / `.env.local` and Vercel `plain` variables | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_AUTH_PROVIDER`, `VITE_TURN_URL`, `VITE_STUN_URL` |
| **Server-only runtime** | No — read only by `api/`, `server/` and Supabase Edge Functions | `.env.local` / Vercel (encrypted) / Supabase secrets / GitHub repo secrets | `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HASH_SECRET`, `ADMIN_SESSION_SECRET`, `RESEND_API_KEY`, `SUPABASE_DB_URL` |
| **Operator-only** | No — never part of any product runtime | `.env.local` or an exported shell variable, only while a manual script runs | `LIVE_SMOKE_*`, `VERCEL_TOKEN`, `VERCEL_PROJECT_ID` |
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
| `OTP_HASH_SECRET` | Server-only | Hashing signup/recovery codes (`api/auth/email-code.js`, `supabase/functions/email-code`) and recovering them in the smoke test | The Edge Function fails closed rather than reusing another key; the mailbox-free smoke code path is unavailable |
| `LIVE_SMOKE_ENABLED` | Operator-only | Opting in to `npm run smoke:live` | The smoke flow stays inert (it is off unless set to `1`/`true`/`yes`/`on`) |
| `LIVE_SMOKE_EMAIL_BASE` / `LIVE_SMOKE_PASSWORD` | Operator-only | Creating the four throwaway accounts | The smoke flow refuses to run |
| `LIVE_SMOKE_MAILBOX_URL` *or* `OTP_HASH_SECRET` | Operator-only | Reading the four-digit codes back | With neither, the smoke flow refuses to run; with the mailbox alone it needs no service-role key |
| `CREDENTIAL_VAULT_KEY` | Local-only | Reading/writing the encrypted rotation vault | Rotation and rollback are refused |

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
| GitHub Actions | Repository secrets | `VERCEL_DEPLOY_HOOK_URL`, `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID`, `SUPABASE_DB_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `RESEND_FROM`, `ADMIN_SESSION_SECRET`, `CREDENTIAL_VAULT_KEY`. |
| Live smoke test | `.env.local` or an exported shell variable | Operator-only. Never pushed to Vercel or baked into a build. |

`scripts/generate-runtime-env.js` merges local files into `.env.production` and
`.vercel-runtime-env.json`; only the keys in its allow-list are written, so
operator-only credentials (`LIVE_SMOKE_*`, `CREDENTIAL_VAULT_KEY`) can never
reach the generated runtime environment or a deployment.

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
