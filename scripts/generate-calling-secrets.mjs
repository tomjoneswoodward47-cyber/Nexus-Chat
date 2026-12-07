#!/usr/bin/env node
// Provisions the Operator secrets that gate incoming-call notifications.
//
// WHAT THIS CAN GENERATE
//   CENTRIFUGO_TOKEN_HMAC_SECRET — a shared secret between our own token endpoint
//   (server/realtime/tokenHandler.js) and our own Centrifugo container. We own
//   both ends, so we generate it here at 384-bit strength (48 random bytes,
//   base64). This is the only calling secret that is ours to mint.
//
// WHAT THIS CANNOT GENERATE (and never fabricates)
//   APNS_* (Apple Push Notification service) — the .p8 private key and its Team
//   ID / Key ID are issued by the Apple Developer portal. A fabricated key does
//   not authenticate against Apple; it only breaks pushes silently.
//   FCM_* (Firebase Cloud Messaging) — the service-account private key, client
//   email and project id come from a Firebase console service-account JSON.
//   These are pasted by the Operator; this script scaffolds and validates them.
//
// The generated/pasted values are written to .env.local (gitignored) inside a
// managed block, so re-running the script never clobbers values the Operator has
// already filled in. Run `--force` to rotate the Centrifugo secret deliberately.
//
// Usage:
//   node scripts/generate-calling-secrets.mjs             # preview (no writes)
//   node scripts/generate-calling-secrets.mjs --write     # persist to .env.local
//   node scripts/generate-calling-secrets.mjs --check     # validate current values
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TARGET_FILE = '.env.local'
const BLOCK_BEGIN = '# >>> calling-notifications (managed by scripts/generate-calling-secrets.mjs) >>>'
const BLOCK_END = '# <<< calling-notifications (managed) <<<'

// Keys this script owns, in the order they are written. `generated: true` marks
// the one value we mint; the rest are operator-supplied or fixed defaults.
export const MANAGED_KEYS = [
  { key: 'CENTRIFUGO_TOKEN_HMAC_SECRET', generated: true },
  { key: 'VITE_REALTIME_URL', operator: true },
  { key: 'APNS_TEAM_ID', operator: true },
  { key: 'APNS_KEY_ID', operator: true },
  { key: 'APNS_PRIVATE_KEY', operator: true, multiline: true },
  { key: 'APNS_TOPIC', default: 'com.nexus.chat.app' },
  { key: 'APNS_ENV', default: 'production' },
  { key: 'FCM_PROJECT_ID', operator: true },
  { key: 'FCM_CLIENT_EMAIL', operator: true },
  { key: 'FCM_PRIVATE_KEY', operator: true, multiline: true },
]

const PLACEHOLDER_HINTS = ['your_', 'changeme', 'replace-me', 'example.com', 'your-', 'todo']

export function looksPlaceholder(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (!text) return true
  return PLACEHOLDER_HINTS.some((hint) => text.includes(hint))
}

// Byte length of a secret encoded as hex or base64 (falls back to raw length).
export function decodedByteLength(value) {
  const text = String(value ?? '').trim()
  if (!text) return 0
  if (/^[0-9a-fA-F]+$/.test(text) && text.length % 2 === 0 && text.length >= 32) return text.length / 2
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(text) && text.length % 4 === 0) return Buffer.from(text, 'base64').length
  return text.length
}

// Mints a fresh Centrifugo HMAC secret: 48 random bytes (384-bit), base64.
export function generateHmacSecret() {
  return crypto.randomBytes(48).toString('base64')
}

export function parseEnv(text) {
  const values = {}
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx === -1) continue
    const key = trimmed.slice(0, idx).trim()
    let value = trimmed.slice(idx + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    values[key] = value
  }
  return values
}

// Removes any previous managed block so it can be rewritten in place.
export function stripManagedBlock(text) {
  const lines = String(text || '').split(/\r?\n/)
  const out = []
  let inside = false
  for (const line of lines) {
    if (line.trim() === BLOCK_BEGIN) { inside = true; continue }
    if (line.trim() === BLOCK_END) { inside = false; continue }
    if (!inside) out.push(line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '')
}

// The value to write for a key: an explicit default, a freshly generated secret,
// or the value already present (so operator entries survive a re-run).
export function resolveValue(spec, { existing, force }) {
  if (spec.default !== undefined) return spec.default
  const current = existing[spec.key]
  if (spec.generated) {
    if (!force && current && !looksPlaceholder(current) && decodedByteLength(current) >= 32) return current
    return generateHmacSecret()
  }
  return current && !looksPlaceholder(current) ? current : ''
}

// Formats a value for a single-line .env entry (private keys keep literal \n).
export function formatValue(value, spec = {}) {
  const text = String(value ?? '')
  if (!text) return ''
  if (spec.multiline) return text.replace(/\r?\n/g, '\\n')
  if (/^[A-Za-z0-9_./:@+-]+$/.test(text)) return text
  return JSON.stringify(text)
}

export function buildManagedBlock(values) {
  const lines = [BLOCK_BEGIN]
  for (const spec of MANAGED_KEYS) {
    if (spec.operator && !values[spec.key]) {
      lines.push(`# Operator-supplied (see docs/calling-notifications.md): fill in and re-run --check`)
    }
    lines.push(`${spec.key}=${formatValue(values[spec.key], spec)}`)
  }
  lines.push(BLOCK_END)
  return lines.join('\n')
}

// Validates strength/format of every calling secret. Returns { ok, issues, pending }.
export function validateSecrets(env) {
  const issues = []
  const pending = []

  const hmac = env.CENTRIFUGO_TOKEN_HMAC_SECRET
  if (looksPlaceholder(hmac)) pending.push('CENTRIFUGO_TOKEN_HMAC_SECRET')
  else if (decodedByteLength(hmac) < 32) issues.push('CENTRIFUGO_TOKEN_HMAC_SECRET is weaker than 32 bytes; rotate it')

  const require = (key, check, message) => {
    const value = env[key]
    if (looksPlaceholder(value)) { pending.push(key); return }
    if (check && !check(value)) issues.push(`${key}: ${message}`)
  }

  require('VITE_REALTIME_URL', (v) => /^wss?:\/\//.test(v), 'must be a ws:// or wss:// URL')
  require('APNS_TEAM_ID', (v) => /^[A-Z0-9]{10}$/.test(v), 'must be a 10-character Apple Team ID')
  require('APNS_KEY_ID', (v) => /^[A-Z0-9]{10}$/.test(v), 'must be a 10-character Apple Key ID')
  require('APNS_PRIVATE_KEY', (v) => v.startsWith('-----BEGIN PRIVATE KEY-----'), 'must be the ES256 .p8 key in PEM form')
  require('APNS_TOPIC', (v) => /^[A-Za-z0-9.-]+$/.test(v), 'must be the app bundle id')
  require('FCM_PROJECT_ID', () => true)
  require('FCM_CLIENT_EMAIL', (v) => v.includes('@') && v.includes('gserviceaccount.com'), 'must be a Firebase service-account email')
  require('FCM_PRIVATE_KEY', (v) => v.startsWith('-----BEGIN PRIVATE KEY-----'), 'must be the service-account key in PEM form')

  return { ok: issues.length === 0 && pending.length === 0, issues, pending }
}

function readEnv(file) {
  const full = path.join(ROOT, file)
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : ''
}

function fingerprint(value) {
  const text = String(value ?? '')
  if (!text) return '(unset)'
  return `${text.slice(0, 6)}…${text.slice(-4)} (${decodedByteLength(text)} bytes)`
}

function main() {
  const args = new Set(process.argv.slice(2))
  const write = args.has('--write')
  const checkOnly = args.has('--check')
  const force = args.has('--force')

  const raw = readEnv(TARGET_FILE)
  const existing = { ...parseEnv(stripManagedBlock(raw)), ...parseEnv(raw) }
  const values = {}
  for (const spec of MANAGED_KEYS) values[spec.key] = resolveValue(spec, { existing, force })

  const { ok, issues, pending } = validateSecrets(values)

  if (checkOnly) {
    const verdict = ok ? 'PASS' : 'INCOMPLETE'
    console.log(`[calling-secrets] ${verdict} — Centrifugo HMAC ${fingerprint(values.CENTRIFUGO_TOKEN_HMAC_SECRET)}`)
    if (pending.length) console.log(`[calling-secrets] Operator must supply: ${pending.join(', ')}`)
    if (issues.length) for (const issue of issues) console.error(`[calling-secrets] ISSUE ${issue}`)
    process.exit(ok ? 0 : 1)
  }

  const rotatedHmac = force || !existing.CENTRIFUGO_TOKEN_HMAC_SECRET
  console.log(`[calling-secrets] ${rotatedHmac ? 'generated' : 'kept'} CENTRIFUGO_TOKEN_HMAC_SECRET ${fingerprint(values.CENTRIFUGO_TOKEN_HMAC_SECRET)}`)
  if (pending.length) console.log(`[calling-secrets] Operator must still supply: ${pending.join(', ')}`)
  if (issues.length) for (const issue of issues) console.error(`[calling-secrets] ISSUE ${issue}`)

  const block = buildManagedBlock(values)
  if (write) {
    const next = `${stripManagedBlock(raw).replace(/\s*$/, '')}\n\n${block}\n`.replace(/^\n+/, '')
    fs.writeFileSync(path.join(ROOT, TARGET_FILE), next, 'utf8')
    console.log(`[calling-secrets] Wrote managed block to ${TARGET_FILE}.`)
  } else {
    console.log(`[calling-secrets] Dry run — pass --write to persist to ${TARGET_FILE}.`)
    console.log(block)
  }
  process.exit(issues.length ? 1 : 0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
