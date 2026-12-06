import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { redact } from '../scripts/live-smoke.mjs'

// Locks the open-source credential contract documented in
// docs/credential-management.md: the committed template ships only names and
// placeholders, operator credentials stay inert by default, secrets are never
// printed, and the local vault / env files never enter version control.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

// The operator credentials this repo standardizes. `required` values must appear
// in the committed template; every one must carry a placeholder, not a real value.
const OPERATOR_KEYS = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'OTP_HASH_SECRET',
  'CREDENTIAL_VAULT_KEY',
  'LIVE_SMOKE_ENABLED',
  'LIVE_SMOKE_EMAIL_BASE',
  'LIVE_SMOKE_PASSWORD',
  'LIVE_SMOKE_MAILBOX_URL',
  'LIVE_SMOKE_MAILBOX_TOKEN',
  'LIVE_SMOKE_EMAIL_A',
  'LIVE_SMOKE_EMAIL_OWNER',
  'LIVE_SMOKE_EMAIL_PEER',
  'LIVE_SMOKE_EMAIL_OUTSIDER',
]

function envValue(text, key) {
  const match = text.match(new RegExp(`^${key}[ \\t]*=[ \\t]*(.*)$`, 'm'))
  return match ? match[1].trim().replace(/^["']|["']$/g, '') : null
}

function gitIgnored(relPath) {
  const result = spawnSync('git', ['check-ignore', '--no-index', '-q', relPath], { cwd: ROOT, encoding: 'utf8' })
  if (result.error) return null
  return result.status === 0
}

test('.env.example declares every operator credential', () => {
  const example = read('.env.example')
  for (const key of OPERATOR_KEYS) {
    assert.match(example, new RegExp(`^${key}=`, 'm'), `.env.example must declare ${key}`)
  }
})

test('the live smoke test is opt-in and off by default in the template', () => {
  const value = envValue(read('.env.example'), 'LIVE_SMOKE_ENABLED')
  assert.equal(value, '', 'LIVE_SMOKE_ENABLED must be empty in the committed template')
})

test('server-only secrets never carry a VITE_ prefix in the template', () => {
  const example = read('.env.example')
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'OTP_HASH_SECRET', 'ADMIN_SESSION_SECRET', 'RESEND_API_KEY']) {
    assert.equal(
      new RegExp(`^VITE_${key}=`, 'm').test(example),
      false,
      `${key} must not be exposed to the browser bundle as VITE_${key}`,
    )
  }
})

test('.env.example ships placeholders, never real secret material', () => {
  const example = read('.env.example')
  const patterns = [
    { name: 'Supabase secret key', re: /sb_secret_[A-Za-z0-9_-]{8,}/ },
    { name: 'Supabase publishable key', re: /sb_publishable_[A-Za-z0-9_-]{8,}/ },
    { name: 'legacy JWT', re: /eyJhbGciOiJ[A-Za-z0-9_-]{10,}/ },
    { name: 'live database password', re: /postgres(?:ql)?:\/\/[^\s:@]+:(?!your-)[^\s:@]{6,}@/i },
    { name: 'raw hex secret', re: /=\s*[0-9a-f]{64}\s*$/im },
  ]
  for (const { name, re } of patterns) {
    assert.equal(re.test(example), false, `.env.example must not embed a real ${name}`)
  }
  // The secrets it does declare are placeholders.
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'OTP_HASH_SECRET', 'CREDENTIAL_VAULT_KEY', 'RESEND_API_KEY']) {
    assert.match(String(envValue(example, key)), /your_/, `${key} must use a your_… placeholder`)
  }
})

test('the smoke redact helper never returns the full secret', () => {
  const secret = 'super-secret-live-smoke-value-that-must-never-be-printed'
  const shown = redact(secret)
  assert.notEqual(shown, secret)
  assert.equal(shown.includes(secret), false)
  assert.ok(shown.length < secret.length)
  assert.equal(redact(''), '')
})

test('the smoke flow requires an explicit opt-in and refuses without credentials', () => {
  const source = read(path.join('scripts', 'live-smoke.mjs'))
  // Enabling the flow needs a truthy LIVE_SMOKE_ENABLED.
  assert.match(source, /LIVE_SMOKE_ENABLED/)
  assert.match(source, /\/\^\(1\|true\|yes\|on\)\$\/i\.test/)
  // Missing credentials must abort with a non-zero exit rather than run partially.
  assert.match(source, /Refusing to run: missing/)
  assert.match(source, /process\.exitCode = 1/)
})

test('operator and local-only credentials stay out of the deploy environment', () => {
  for (const rel of [
    path.join('scripts', 'generate-runtime-env.js'),
    path.join('scripts', 'sync-vercel-env.js'),
  ]) {
    const source = read(rel)
    assert.equal(/LIVE_SMOKE_/.test(source), false, `${rel} must not push LIVE_SMOKE_* to a deployment`)
    assert.equal(/CREDENTIAL_VAULT_KEY/.test(source), false, `${rel} must not push CREDENTIAL_VAULT_KEY to a deployment`)
  }
})

test('the credential vault and local env files stay out of version control', (t) => {
  if (gitIgnored('.env.local') === null) {
    t.skip('git is not available in this environment')
    return
  }
  assert.equal(gitIgnored('.nexus-credentials/rotation-vault.json'), true, 'the credential vault must stay ignored')
  assert.equal(gitIgnored('.env.local'), true, '.env.local must stay ignored')
  assert.equal(gitIgnored('.env'), true, '.env must stay ignored')
  assert.equal(gitIgnored('.env.example'), false, '.env.example is the committed template')
})

test('the credential guide documents every operator credential', () => {
  const doc = read(path.join('docs', 'credential-management.md'))
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'OTP_HASH_SECRET', 'LIVE_SMOKE_ENABLED', 'CREDENTIAL_VAULT_KEY']) {
    assert.match(doc, new RegExp(key), `docs/credential-management.md must document ${key}`)
  }
})
