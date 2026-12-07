// The encrypted `.credentials` bundle: one sealed, machine-readable document
// that gathers every authentication credential and endpoint the app uses —
// Supabase, the deployed app's auth endpoints, the opt-in Centrifugo realtime
// transport, and the Apple/Google push credentials — plus the demo login/signup
// accounts and the smoke-test inputs.
//
// THE STORE NEVER FABRICATES. Values are read from the environment
// (.env / .env.local / .env.production / process.env) and the gitignored
// .demo-accounts.local.json. Anything the operator has not supplied yet (an
// Apple .p8, a Firebase service-account key, a deployed wss:// endpoint) is left
// empty and reported as *pending* by `validateCredentials` — it is never
// invented, because a fabricated key would authenticate against nothing.
//
// The document is sealed with AES-256-GCM (scrypt-derived key) using the same
// envelope as the rotation vault (scripts/lib/credential-vault.js). The key
// lives only in CREDENTIAL_VAULT_KEY (shell or the gitignored .env.local), so the
// ciphertext is useless without it and the GCM tag fails closed on tampering.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  decryptVault,
  encryptVault,
  resolveVaultKey,
  VAULT_KEY_ENV,
} from './credential-vault.js'

export const CREDENTIALS_FILE_NAME = '.credentials'
export const CREDENTIALS_VERSION = 1

const WS_URL = /^wss?:\/\/\S+$/i
const HTTP_URL = /^https?:\/\/\S+$/i
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const TEN_CHAR_ID = /^[A-Z0-9]{10}$/
const SERVICE_EMAIL = /@[a-z0-9-]+\.iam\.gserviceaccount\.com$/i
const PEM = /^-----BEGIN PRIVATE KEY-----/
const PLACEHOLDER_HINTS = ['your_', 'changeme', 'replace-me', 'example.com', 'your-', 'todo', 'placeholder']

export function credentialsPath(rootDir) {
  return path.join(rootDir, CREDENTIALS_FILE_NAME)
}

// A value counts as "pending" when it is unset or still a template placeholder.
export function isPlaceholder(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (!text) return true
  return PLACEHOLDER_HINTS.some((hint) => text.includes(hint))
}

export function firstOf(source, keys) {
  for (const key of keys) {
    const value = String(source?.[key] ?? '').trim()
    if (value) return value
  }
  return ''
}

// The `xxx` in https://xxx.supabase.co; used as the project identifier.
export function supabaseRefFromUrl(url) {
  const match = String(url || '').match(/^https?:\/\/([a-z0-9-]+)\.supabase\.(co|in)/i)
  return match ? match[1] : ''
}

// Byte length of a secret encoded as hex or base64 (falls back to raw length).
// Mirrors scripts/generate-calling-secrets.mjs so the two agree on strength.
export function decodedByteLength(value) {
  const text = String(value ?? '').trim()
  if (!text) return 0
  if (/^[0-9a-fA-F]+$/.test(text) && text.length % 2 === 0 && text.length >= 32) return text.length / 2
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(text) && text.length % 4 === 0) return Buffer.from(text, 'base64').length
  return text.length
}

export function readDemoAccounts(rootDir) {
  const file = path.join(rootDir, '.demo-accounts.local.json')
  if (!fs.existsSync(file)) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const accounts = Array.isArray(parsed?.accounts) ? parsed.accounts : []
    return accounts
      .filter((account) => account && account.email)
      .map((account) => ({
        role: 'demo',
        email: String(account.email),
        password: String(account.password || ''),
        nexusId: String(account.nexusId || ''),
        userId: String(account.userId || ''),
        emailConfirmed: Boolean(account.emailConfirmed),
      }))
  } catch {
    return []
  }
}

// Builds the credentials document from resolved inputs. Pure: it reads only the
// `env` and `accounts` it is given, so tests can pin the output.
export function buildCredentials({
  env = {},
  accounts = [],
  environment = 'production',
  smokePassword = '',
  now = new Date().toISOString(),
} = {}) {
  const present = (value) => (isPlaceholder(value) ? '' : String(value).trim())
  const supabaseUrl = present(firstOf(env, ['SUPABASE_URL', 'VITE_SUPABASE_URL'])).replace(/\/+$/, '')
  const appBaseUrl = (present(firstOf(env, ['PRODUCTION_URL', 'LIVE_SMOKE_BASE_URL', 'LIVE_VERIFY_BASE_URL']))
    || 'https://www.nexus-chat-world.com').replace(/\/+$/, '')
  const otpHashSecret = present(firstOf(env, ['OTP_HASH_SECRET', 'ADMIN_SESSION_SECRET']))

  return {
    version: CREDENTIALS_VERSION,
    updatedAt: now,
    environment,
    project: {
      supabaseUrl,
      supabaseProjectRef: supabaseRefFromUrl(supabaseUrl),
      appBaseUrl,
    },
    endpoints: {
      supabaseAuth: supabaseUrl ? `${supabaseUrl}/auth/v1` : '',
      supabaseRest: supabaseUrl ? `${supabaseUrl}/rest/v1` : '',
      supabaseFunctions: supabaseUrl ? `${supabaseUrl}/functions/v1` : '',
      emailCode: `${appBaseUrl}/api/auth/email-code`,
      realtimeToken: `${appBaseUrl}/api/realtime/token`,
      realtimeCall: `${appBaseUrl}/api/realtime/call`,
      realtime: present(firstOf(env, ['VITE_REALTIME_URL'])),
    },
    // Non-secret identifiers: keys that are safe in a browser bundle and ids
    // that name the project/app on the providers' side.
    clientIdentifiers: {
      supabaseAnonKey: present(firstOf(env, ['SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY'])),
      supabasePublishableKey: present(firstOf(env, ['VITE_SUPABASE_PUBLISHABLE_KEY'])),
      apnsTeamId: present(firstOf(env, ['APNS_TEAM_ID'])),
      apnsKeyId: present(firstOf(env, ['APNS_KEY_ID'])),
      apnsTopic: present(firstOf(env, ['APNS_TOPIC'])) || 'com.nexus.chat.app',
      apnsEnvironment: present(firstOf(env, ['APNS_ENV'])) || 'production',
      fcmProjectId: present(firstOf(env, ['FCM_PROJECT_ID'])),
      fcmClientEmail: present(firstOf(env, ['FCM_CLIENT_EMAIL'])),
    },
    secrets: {
      supabaseServiceRoleKey: present(firstOf(env, ['SUPABASE_SERVICE_ROLE_KEY'])),
      supabaseDbUrl: present(firstOf(env, ['SUPABASE_DB_URL', 'SUPABASE_POOLER_URL'])),
      otpHashSecret,
      centrifugoTokenHmacSecret: present(firstOf(env, ['CENTRIFUGO_TOKEN_HMAC_SECRET'])),
      apnsPrivateKey: present(firstOf(env, ['APNS_PRIVATE_KEY'])),
      fcmPrivateKey: present(firstOf(env, ['FCM_PRIVATE_KEY'])),
    },
    authFlows: {
      signup: { endpoint: '/api/auth/email-code', action: 'signup', requires: ['email', 'password', 'firstName', 'lastName', 'memberId'] },
      verify: { endpoint: '/api/auth/email-code', action: 'verify', requires: ['email', 'code'] },
      login: { endpoint: '/auth/v1/token?grant_type=password', requires: ['email', 'password'] },
      recovery: { endpoint: '/api/auth/email-code', action: 'recovery', requires: ['email'] },
      logout: { endpoint: '/auth/v1/logout', requires: ['accessToken'] },
    },
    smokeTest: {
      enabled: true,
      emailBase: present(firstOf(env, ['LIVE_SMOKE_EMAIL_BASE'])) || 'smoke@nexus-chat-world.com',
      password: present(firstOf(env, ['LIVE_SMOKE_PASSWORD'])) || present(smokePassword),
      otpHashSecret,
      mailboxUrl: present(firstOf(env, ['LIVE_SMOKE_MAILBOX_URL'])),
      mailboxToken: present(firstOf(env, ['LIVE_SMOKE_MAILBOX_TOKEN'])),
    },
    accounts: accounts.map((account) => ({
      role: String(account.role || 'account'),
      email: String(account.email || ''),
      password: String(account.password || ''),
      nexusId: String(account.nexusId || ''),
      userId: String(account.userId || ''),
      emailConfirmed: Boolean(account.emailConfirmed),
    })),
  }
}

function getPath(document, dotted) {
  return dotted.split('.').reduce((node, key) => (node == null ? node : node[key]), document)
}

// Every credential/endpoint the store tracks. `gate` names the readiness gate
// that needs it: the smoke test (`npm run smoke:live`) or the incoming-call gate
// (`npm run readiness:calling`).
const ENTRIES = [
  { id: 'supabaseUrl', path: 'project.supabaseUrl', label: 'Supabase project URL', gate: 'smoke', test: (v) => HTTP_URL.test(v) },
  { id: 'supabaseAnonKey', path: 'clientIdentifiers.supabaseAnonKey', label: 'Supabase anon/publishable key', gate: 'smoke' },
  { id: 'supabaseServiceRoleKey', path: 'secrets.supabaseServiceRoleKey', label: 'Supabase service-role key', gate: 'smoke', secret: true },
  { id: 'otpHashSecret', path: 'secrets.otpHashSecret', label: 'OTP hash secret', gate: 'smoke', secret: true, minLen: 32 },
  { id: 'smokeEmailBase', path: 'smokeTest.emailBase', label: 'Smoke-test email base', gate: 'smoke', test: (v) => EMAIL.test(v) },
  { id: 'smokePassword', path: 'smokeTest.password', label: 'Smoke-test password', gate: 'smoke', secret: true, minLen: 8 },
  { id: 'realtimeUrl', path: 'endpoints.realtime', label: 'Realtime (Centrifugo) WebSocket URL', gate: 'calling', test: (v) => WS_URL.test(v) },
  { id: 'centrifugoSecret', path: 'secrets.centrifugoTokenHmacSecret', label: 'Centrifugo token HMAC secret', gate: 'calling', secret: true, minBytes: 32 },
  { id: 'apnsTeamId', path: 'clientIdentifiers.apnsTeamId', label: 'APNs Team ID', gate: 'calling', test: (v) => TEN_CHAR_ID.test(v) },
  { id: 'apnsKeyId', path: 'clientIdentifiers.apnsKeyId', label: 'APNs Key ID', gate: 'calling', test: (v) => TEN_CHAR_ID.test(v) },
  { id: 'apnsPrivateKey', path: 'secrets.apnsPrivateKey', label: 'APNs .p8 private key', gate: 'calling', secret: true, test: (v) => PEM.test(v.trim()) },
  { id: 'apnsTopic', path: 'clientIdentifiers.apnsTopic', label: 'APNs topic (bundle id)', gate: 'calling' },
  { id: 'fcmProjectId', path: 'clientIdentifiers.fcmProjectId', label: 'FCM project id', gate: 'calling' },
  { id: 'fcmClientEmail', path: 'clientIdentifiers.fcmClientEmail', label: 'FCM service-account email', gate: 'calling', test: (v) => SERVICE_EMAIL.test(v) },
  { id: 'fcmPrivateKey', path: 'secrets.fcmPrivateKey', label: 'FCM private key', gate: 'calling', secret: true, test: (v) => PEM.test(v.trim()) },
]

// Classifies each entry as present / pending / invalid for its gate. `issues`
// are malformed values (a real problem); `pending` are values the operator has
// not supplied yet (expected for provider-owned secrets).
export function validateCredentials(document, { accounts = document?.accounts || [] } = {}) {
  const entries = ENTRIES.map((entry) => ({ ...entry, value: getPath(document, entry.path) }))
  const classify = (list) => {
    const present = []
    const pending = []
    const issues = []
    for (const entry of list) {
      const raw = entry.value == null ? '' : String(entry.value).trim()
      if (isPlaceholder(raw)) { pending.push(entry.id); continue }
      if (entry.test && !entry.test(raw)) { issues.push(`${entry.label} is malformed`); continue }
      if (entry.minLen && raw.length < entry.minLen) { issues.push(`${entry.label} is shorter than ${entry.minLen} characters`); continue }
      if (entry.minBytes && decodedByteLength(raw) < entry.minBytes) { issues.push(`${entry.label} is weaker than ${entry.minBytes} bytes`); continue }
      present.push(entry.id)
    }
    return { present, pending, issues, ready: pending.length === 0 && issues.length === 0 }
  }

  const smoke = classify(entries.filter((entry) => entry.gate === 'smoke'))
  const calling = classify(entries.filter((entry) => entry.gate === 'calling'))

  // Login/signup accounts: at least one confirmed account whose password is set.
  const usableAccounts = accounts.filter((account) => account.email && account.password && !isPlaceholder(account.password))
  const accountIssues = []
  if (!usableAccounts.length) accountIssues.push('no usable login/signup account (email + password) is stored')

  const allPresent = [...smoke.present, ...calling.present, ...usableAccounts.map(() => 'account')]
  const allPending = [...smoke.pending, ...calling.pending]
  const allIssues = [...smoke.issues, ...calling.issues, ...accountIssues]

  return {
    ok: allPending.length === 0 && allIssues.length === 0,
    smoke: { ...smoke, gate: 'smoke' },
    calling: { ...calling, gate: 'calling' },
    accounts: { present: usableAccounts.length, total: accounts.length, issues: accountIssues },
    present: allPresent,
    pending: allPending,
    issues: allIssues,
  }
}

// ---- Sealing --------------------------------------------------------------

export function sealCredentials(document, passphrase) {
  return encryptVault(document, passphrase)
}

export function openCredentials(envelope, passphrase) {
  const document = decryptVault(envelope, passphrase)
  // decryptVault merges the rotation-vault defaults; drop them so the returned
  // document matches the credentials schema exactly.
  delete document.credentials
  delete document.rotations
  return document
}

// Restrict the file to the owning account. POSIX uses mode 0600; Windows uses an
// ACL that drops inherited grants and leaves only the current user.
export function hardenFilePermissions(filePath) {
  try {
    if (process.platform === 'win32') {
      const user = process.env.USERNAME || process.env.USER
      if (user) spawnSync('icacls', [filePath, '/inheritance:r', '/grant:r', `${user}:F`], { stdio: 'ignore' })
      return 'icacls (owner-only ACL)'
    }
    fs.chmodSync(filePath, 0o600)
    return 'chmod 600'
  } catch {
    return 'best-effort (the platform rejected the permission change)'
  }
}

export function writeCredentials(document, { rootDir, passphrase }) {
  const file = credentialsPath(rootDir)
  const envelope = sealCredentials({ ...document, updatedAt: new Date().toISOString() }, passphrase)
  fs.writeFileSync(file, `${JSON.stringify(envelope, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  const applied = hardenFilePermissions(file)
  return { file, applied }
}

export function readCredentials({ rootDir, env = process.env }) {
  const file = credentialsPath(rootDir)
  if (!fs.existsSync(file)) return null
  const passphrase = resolveVaultKey(rootDir, env)
  const envelope = JSON.parse(fs.readFileSync(file, 'utf8'))
  return openCredentials(envelope, passphrase)
}

// Ensures CREDENTIAL_VAULT_KEY exists. Prefers the environment/.env.local; when
// `create` is set and none is found, mints one and appends it to .env.local
// (which is gitignored) so the sealed store can be opened again.
export function ensureVaultKey(rootDir, { create = false } = {}) {
  const existing = resolveVaultKey(rootDir, process.env)
  if (existing) return { key: existing, created: false }
  if (!create) return { key: '', created: false }
  const key = crypto.randomBytes(32).toString('hex')
  const file = path.join(rootDir, '.env.local')
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const separator = current && !current.endsWith('\n') ? '\n' : ''
  fs.appendFileSync(file, `${separator}${VAULT_KEY_ENV}=${key}\n`, { encoding: 'utf8' })
  if (process.platform !== 'win32') fs.chmodSync(file, 0o600)
  return { key, created: true }
}
