import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  buildCredentials,
  decodedByteLength,
  isPlaceholder,
  readCredentials,
  readDemoAccounts,
  supabaseRefFromUrl,
  validateCredentials,
  writeCredentials,
} from '../scripts/lib/credentials-store.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

// A full, well-formed environment for both gates.
const FULL_ENV = {
  SUPABASE_URL: 'https://vitmhynebbaiahayylid.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.public-anon',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJservice-role-token-value',
  SUPABASE_DB_URL: 'postgresql://postgres:pw@db.vitmhynebbaiahayylid.supabase.co:5432/postgres',
  OTP_HASH_SECRET: 'a-'.repeat(24),
  CENTRIFUGO_TOKEN_HMAC_SECRET: Buffer.alloc(48, 7).toString('base64'),
  VITE_REALTIME_URL: 'wss://realtime.nexus-chat-world.com/connection/websocket',
  APNS_TEAM_ID: 'ABCD123456',
  APNS_KEY_ID: 'ABCDEF1234',
  APNS_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMIGT...\\n-----END PRIVATE KEY-----',
  APNS_TOPIC: 'com.nexus.chat.app',
  FCM_PROJECT_ID: 'nexus-proj',
  FCM_CLIENT_EMAIL: 'svc@nexus-proj.iam.gserviceaccount.com',
  FCM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMIIE...\\n-----END PRIVATE KEY-----',
}

const ACCOUNTS = [
  { role: 'demo', email: 'demo1@nexus-chat-world.com', password: 'uP2rm5$tgJWKaL^Pjnenb@h*', nexusId: '1000000001', userId: 'b55a7026', emailConfirmed: true },
]

// ---- pure helpers ---------------------------------------------------------

test('isPlaceholder treats unset and template values as pending', () => {
  assert.equal(isPlaceholder(''), true)
  assert.equal(isPlaceholder('   '), true)
  assert.equal(isPlaceholder('your_team_id'), true)
  assert.equal(isPlaceholder('wss://rt.example.com/connection/websocket'), true)
  assert.equal(isPlaceholder('com.nexus.chat.app'), false)
})

test('decodedByteLength measures hex and base64 secrets by their bytes', () => {
  assert.equal(decodedByteLength(Buffer.alloc(32).toString('hex')), 32)
  // 0xff bytes encode to a base64 string containing '/', so it is read as base64.
  assert.equal(decodedByteLength(Buffer.alloc(48, 0xff).toString('base64')), 48)
  assert.equal(decodedByteLength('short'), 5)
})

test('supabaseRefFromUrl extracts the project ref', () => {
  assert.equal(supabaseRefFromUrl('https://vitmhynebbaiahayylid.supabase.co'), 'vitmhynebbaiahayylid')
  assert.equal(supabaseRefFromUrl('https://abcdefghijklm.supabase.in'), 'abcdefghijklm')
  assert.equal(supabaseRefFromUrl('not-a-url'), '')
})

// ---- build ----------------------------------------------------------------

test('buildCredentials gathers endpoints, identifiers, secrets and flows', () => {
  const doc = buildCredentials({ env: FULL_ENV, accounts: ACCOUNTS, smokePassword: 'smoke-pass-123', now: '2026-12-06T00:00:00.000Z' })
  assert.equal(doc.version, 1)
  assert.equal(doc.project.supabaseUrl, 'https://vitmhynebbaiahayylid.supabase.co')
  assert.equal(doc.project.supabaseProjectRef, 'vitmhynebbaiahayylid')
  assert.equal(doc.endpoints.supabaseAuth, 'https://vitmhynebbaiahayylid.supabase.co/auth/v1')
  assert.equal(doc.endpoints.realtime, 'wss://realtime.nexus-chat-world.com/connection/websocket')
  assert.equal(doc.clientIdentifiers.apnsTopic, 'com.nexus.chat.app')
  assert.equal(doc.secrets.centrifugoTokenHmacSecret, FULL_ENV.CENTRIFUGO_TOKEN_HMAC_SECRET)
  assert.equal(doc.smokeTest.password.length > 0, true)
  assert.equal(doc.accounts.length, 1)
  for (const flow of ['signup', 'verify', 'login', 'recovery', 'logout']) {
    assert.ok(doc.authFlows[flow], `authFlows.${flow} must exist`)
  }
})

test('buildCredentials drops placeholder provider values instead of storing them', () => {
  const doc = buildCredentials({
    env: { ...FULL_ENV, VITE_REALTIME_URL: 'wss://rt.example.com/c', APNS_TEAM_ID: 'your_team' },
  })
  assert.equal(doc.endpoints.realtime, '')
  assert.equal(doc.clientIdentifiers.apnsTeamId, '')
})

test('buildCredentials defaults the APNs bundle id and environment', () => {
  const doc = buildCredentials({ env: { SUPABASE_URL: 'https://x.supabase.co' } })
  assert.equal(doc.clientIdentifiers.apnsTopic, 'com.nexus.chat.app')
  assert.equal(doc.clientIdentifiers.apnsEnvironment, 'production')
})

// ---- validate -------------------------------------------------------------

test('validateCredentials reports both gates ready on a complete bundle', () => {
  const doc = buildCredentials({ env: FULL_ENV, accounts: ACCOUNTS, smokePassword: 'smoke-pass-123' })
  const report = validateCredentials(doc)
  assert.equal(report.smoke.ready, true, `smoke pending: ${report.smoke.pending.join(', ')}`)
  assert.equal(report.calling.ready, true, `calling pending: ${report.calling.pending.join(', ')}`)
  assert.equal(report.accounts.present, 1)
})

test('validateCredentials lists provider secrets as pending, not invented', () => {
  const doc = buildCredentials({
    env: { SUPABASE_URL: FULL_ENV.SUPABASE_URL, SUPABASE_ANON_KEY: FULL_ENV.SUPABASE_ANON_KEY, OTP_HASH_SECRET: FULL_ENV.OTP_HASH_SECRET },
    accounts: ACCOUNTS,
    smokePassword: 'smoke-pass-123',
  })
  const report = validateCredentials(doc)
  for (const key of ['apnsTeamId', 'apnsPrivateKey', 'fcmProjectId', 'fcmPrivateKey', 'realtimeUrl']) {
    assert.ok(report.calling.pending.includes(key), `${key} must be pending when unset`)
  }
  for (const id of report.calling.present) {
    assert.notEqual(id, 'apnsPrivateKey')
  }
})

test('validateCredentials flags malformed values as issues', () => {
  const doc = buildCredentials({
    env: { ...FULL_ENV, APNS_TEAM_ID: 'SHORT', CENTRIFUGO_TOKEN_HMAC_SECRET: 'weak' },
    accounts: ACCOUNTS,
    smokePassword: 'smoke-pass-123',
  })
  const report = validateCredentials(doc)
  assert.equal(report.calling.ready, false)
  assert.ok(report.issues.some((issue) => /APNs Team ID/.test(issue)))
  assert.ok(report.issues.some((issue) => /weaker than 32 bytes/.test(issue)))
})

test('validateCredentials requires a usable login/signup account', () => {
  const doc = buildCredentials({ env: FULL_ENV, accounts: [], smokePassword: 'smoke-pass-123' })
  const report = validateCredentials(doc)
  assert.ok(report.accounts.issues.some((issue) => /login\/signup account/.test(issue)))
})

// ---- seal / open ----------------------------------------------------------

test('writeCredentials seals the bundle so the plaintext never touches disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creds-'))
  try {
    const doc = buildCredentials({ env: FULL_ENV, accounts: ACCOUNTS, smokePassword: 'smoke-pass-123' })
    const { file } = writeCredentials(doc, { rootDir: dir, passphrase: 'unit-test-key' })
    const onDisk = fs.readFileSync(file, 'utf8')
    assert.doesNotMatch(onDisk, /vitmhynebbaiahayylid/, 'the project url must be encrypted at rest')
    assert.match(onDisk, /"ciphertext"/)
    assert.match(onDisk, /"tag"/)

    const reopened = readCredentials({ rootDir: dir, env: { CREDENTIAL_VAULT_KEY: 'unit-test-key' } })
    assert.equal(reopened.project.supabaseUrl, FULL_ENV.SUPABASE_URL)
    assert.deepEqual(reopened.accounts, doc.accounts)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('readCredentials fails closed on a wrong key or tampering', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creds-'))
  try {
    const doc = buildCredentials({ env: FULL_ENV, accounts: ACCOUNTS, smokePassword: 'smoke-pass-123' })
    const { file } = writeCredentials(doc, { rootDir: dir, passphrase: 'right-key' })
    assert.throws(() => readCredentials({ rootDir: dir, env: { CREDENTIAL_VAULT_KEY: 'wrong-key' } }), /Could not decrypt/)

    const envelope = JSON.parse(fs.readFileSync(file, 'utf8'))
    envelope.ciphertext = Buffer.from('tampered').toString('base64')
    fs.writeFileSync(file, JSON.stringify(envelope))
    assert.throws(() => readCredentials({ rootDir: dir, env: { CREDENTIAL_VAULT_KEY: 'right-key' } }), /Could not decrypt/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('readDemoAccounts reads the accounts array and tolerates a missing file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creds-'))
  try {
    assert.deepEqual(readDemoAccounts(dir), [])
    fs.writeFileSync(path.join(dir, '.demo-accounts.local.json'), JSON.stringify({
      accounts: [{ email: 'demo@x.com', password: 'pw', nexusId: '100', userId: 'u', emailConfirmed: true }],
    }))
    const accounts = readDemoAccounts(dir)
    assert.equal(accounts.length, 1)
    assert.equal(accounts[0].email, 'demo@x.com')
    assert.equal(accounts[0].emailConfirmed, true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ---- repo wiring ----------------------------------------------------------

test('.gitignore ignores the sealed bundle but keeps the example', () => {
  const gitignore = read('.gitignore')
  assert.match(gitignore, /^\.credentials$/m)
  assert.match(gitignore, /^\.credentials\.\*$/m)
  assert.match(gitignore, /^!\.credentials\.example$/m)
  assert.ok(fs.existsSync(path.join(ROOT, '.credentials.example')))
})

test('.credentials.example documents a parseable schema', () => {
  const example = JSON.parse(read('.credentials.example'))
  for (const key of ['project', 'endpoints', 'clientIdentifiers', 'secrets', 'authFlows', 'smokeTest', 'accounts']) {
    assert.ok(key in example, `.credentials.example must include ${key}`)
  }
})
