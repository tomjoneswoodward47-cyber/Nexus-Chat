import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { APNS_SERVER_KEYS, FCM_SERVER_KEYS, selectCallingEnv } from '../scripts/sync-vercel-env.js'

// Locks the incoming-call notification environment contract: the realtime URL
// and the Centrifugo/APNs/FCM secrets are declared in the template, flow through
// the runtime/Vercel env pipeline, and are validated before a deploy.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const CALLING_KEYS = [
  'VITE_REALTIME_URL',
  'VITE_SIGNALING_URL',
  'JWT_SECRET',
  'CENTRIFUGO_TOKEN_HMAC_SECRET',
  'APNS_TEAM_ID',
  'APNS_KEY_ID',
  'APNS_PRIVATE_KEY',
  'APNS_TOPIC',
  'APNS_ENV',
  'FCM_PROJECT_ID',
  'FCM_CLIENT_EMAIL',
  'FCM_PRIVATE_KEY',
]

// ---- template + build config ----------------------------------------------

test('.env.example declares every calling/notification variable', () => {
  const example = read('.env.example')
  for (const key of CALLING_KEYS) {
    assert.match(example, new RegExp(`^${key}=`, 'm'), `.env.example must declare ${key}`)
  }
})

test('vite.config.js injects VITE_REALTIME_URL into the browser bundle', () => {
  const config = read('vite.config.js')
  assert.match(config, /"import\.meta\.env\.VITE_REALTIME_URL"/, 'vite.config.js must define VITE_REALTIME_URL')
  // A malformed override must degrade to an inert client, not a broken connection.
  assert.match(config, /\^wss\?:\\\/\\\/|wss\?:\\\/\\\//, 'the realtime URL must be validated as a ws(s) URL')
})

test('src/env.d.ts types VITE_REALTIME_URL as a string', () => {
  assert.match(read('src/env.d.ts'), /VITE_REALTIME_URL\??:\s*string/)
})

test('the realtime client reads VITE_REALTIME_URL and mints tokens from the server', () => {
  const client = read('src/lib/realtimeClient.js')
  assert.match(client, /VITE_REALTIME_URL/)
  assert.match(client, /\/api\/realtime\/token/)
})

test('CallContext wires the opt-in realtime transport', () => {
  const context = read('src/lib/CallContext.jsx')
  assert.match(context, /startRealtimeInbox/)
  assert.match(context, /isRealtimeClientConfigured/)
})

// ---- runtime env generator -------------------------------------------------

test('generate-runtime-env.js carries every calling key into the deployment env', () => {
  const source = read('scripts/generate-runtime-env.js')
  for (const key of CALLING_KEYS) {
    assert.match(source, new RegExp(`\\b${key}\\b`), `generate-runtime-env.js must reference ${key}`)
  }
})

// ---- vercel env sync (pure selection) -------------------------------------

test('selectCallingEnv syncs the Centrifugo secret only when present', () => {
  assert.deepEqual(selectCallingEnv({}), {})
  assert.deepEqual(
    selectCallingEnv({ CENTRIFUGO_TOKEN_HMAC_SECRET: 'a-strong-secret-value' }),
    { CENTRIFUGO_TOKEN_HMAC_SECRET: 'a-strong-secret-value' },
  )
  // A placeholder is treated as unset, never pushed.
  assert.deepEqual(selectCallingEnv({ CENTRIFUGO_TOKEN_HMAC_SECRET: 'your_secret' }), {})
})

test('selectCallingEnv syncs each provider as a complete group', () => {
  const full = selectCallingEnv({
    APNS_TEAM_ID: 'ABCD123456',
    APNS_KEY_ID: 'ABCDEF1234',
    APNS_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc',
    APNS_TOPIC: 'com.nexus.chat.app',
    APNS_ENV: 'sandbox',
    FCM_PROJECT_ID: 'nexus-proj',
    FCM_CLIENT_EMAIL: 'svc@nexus-proj.iam.gserviceaccount.com',
    FCM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nxyz',
  })
  for (const key of [...APNS_SERVER_KEYS, 'APNS_ENV', ...FCM_SERVER_KEYS]) {
    assert.ok(key in full, `${key} must be synced when its group is complete`)
  }
  assert.equal(full.APNS_ENV, 'sandbox')
})

test('selectCallingEnv refuses a partial provider group', () => {
  assert.throws(() => selectCallingEnv({ APNS_TEAM_ID: 'ABCD123456' }), /Incomplete Apple Push Notification/)
  assert.throws(() => selectCallingEnv({ FCM_PROJECT_ID: 'nexus-proj' }), /Incomplete Firebase Cloud Messaging/)
  // A fully placeholder group is "absent", not partial.
  assert.deepEqual(selectCallingEnv({ APNS_TEAM_ID: 'your_team', APNS_KEY_ID: 'your_key' }), {})
})

// ---- prebuild validator (spawned) -----------------------------------------

// Force every calling key to an empty value so the run is independent of any
// value the developer happens to have in .env / .env.production.
function neutralize() {
  return Object.fromEntries(CALLING_KEYS.map((key) => [key, '']))
}

function runValidator(overrides = {}) {
  const env = { ...process.env }
  delete env.VERCEL
  delete env.VERCEL_ENV
  delete env.NODE_ENV
  Object.assign(env, { VITE_AUTH_PROVIDER: 'supabase' }, overrides)
  return spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'validate-production-env.js')], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  })
}

test('the prebuild validator reports no calling warnings when the config is absent', () => {
  const result = runValidator(neutralize())
  assert.equal(result.status, 0, `expected a clean local run, got:\n${result.stdout}${result.stderr}`)
  assert.doesNotMatch(result.stderr, /VITE_REALTIME_URL must be|APNs is partially|FCM is partially|shorter than 32 bytes|does not look like a PEM key/)
})

test('the prebuild validator flags a malformed VITE_REALTIME_URL', () => {
  const result = runValidator({ ...neutralize(), VITE_REALTIME_URL: 'http://not-ws.invalid' })
  assert.match(result.stderr, /VITE_REALTIME_URL must be a ws:\/\/ or wss:\/\/ URL/)
})

test('the prebuild validator flags a partial APNs group', () => {
  const result = runValidator({
    ...neutralize(),
    APNS_TEAM_ID: 'ABCD123456',
    APNS_KEY_ID: 'ABCDEF1234',
    APNS_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc',
  })
  assert.match(result.stderr, /APNs is partially configured/)
})

test('the prebuild validator flags a malformed APNs key id', () => {
  const result = runValidator({
    ...neutralize(),
    APNS_TEAM_ID: 'SHORT',
    APNS_KEY_ID: 'ABCDEF1234',
    APNS_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc',
    APNS_TOPIC: 'com.nexus.chat.app',
  })
  assert.match(result.stderr, /must each be 10 characters/)
})

test('the prebuild validator flags a weak Centrifugo secret', () => {
  const result = runValidator({ ...neutralize(), CENTRIFUGO_TOKEN_HMAC_SECRET: 'short-secret' })
  assert.match(result.stderr, /shorter than 32 bytes/)
})
