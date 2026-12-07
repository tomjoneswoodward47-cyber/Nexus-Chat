#!/usr/bin/env node
// Manage the encrypted `.credentials` bundle (scripts/lib/credentials-store.js).
//
//   node scripts/credentials.mjs init [--write]      # build from the environment
//   node scripts/credentials.mjs show                # print the stored values (redacted)
//   node scripts/credentials.mjs validate [--online] # format + completeness, optional live probes
//
// `init` consolidates the values already present in .env / .env.local /
// .env.production and the gitignored .demo-accounts.local.json. Provider-owned
// secrets that are not present yet (Apple .p8, Firebase service-account key, a
// deployed wss:// endpoint) are stored empty and reported as pending — never
// fabricated. Without `--write` it is a dry run and prints the redacted result.
//
// The bundle is sealed with AES-256-GCM under CREDENTIAL_VAULT_KEY. If that key
// is absent, `init --write` mints one and appends it to the gitignored
// .env.local so the store can be reopened.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  CREDENTIALS_FILE_NAME,
  buildCredentials,
  credentialsPath,
  ensureVaultKey,
  isPlaceholder,
  readCredentials,
  readDemoAccounts,
  validateCredentials,
  writeCredentials,
} from './lib/credentials-store.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ---- Environment loading (mirrors scripts/live-smoke.mjs) ------------------

function readEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {}
  const values = {}
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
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

function loadEnv() {
  const merged = {}
  // Same precedence as the readiness gate (scripts/calling-readiness.mjs): the
  // local file is most specific, so it wins over .env / .env.production, which
  // carry the blank operator placeholders for the calling secrets.
  for (const file of ['.env', '.env.production', '.env.local']) {
    Object.assign(merged, readEnvFile(path.join(ROOT, file)))
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (value != null && value !== '') merged[key] = value
  }
  return merged
}

// ---- Redaction ------------------------------------------------------------

// Never print a full secret: keep a short tail and the length so a value can be
// compared across runs without being disclosed.
function redact(value) {
  const text = String(value ?? '')
  if (!text) return '(unset)'
  if (text.length <= 12) return `len ${text.length}`
  return `…${text.slice(-4)} (len ${text.length})`
}

function maskDocument(document) {
  const secrets = ['supabaseServiceRoleKey', 'supabaseDbUrl', 'otpHashSecret', 'centrifugoTokenHmacSecret', 'apnsPrivateKey', 'fcmPrivateKey']
  const clientIdentifiers = { ...document.clientIdentifiers }
  for (const key of ['supabaseAnonKey', 'supabasePublishableKey']) clientIdentifiers[key] = redact(clientIdentifiers[key])
  return {
    ...document,
    clientIdentifiers,
    secrets: Object.fromEntries(Object.entries(document.secrets).map(([key, value]) => [
      key,
      secrets.includes(key) ? redact(value) : value,
    ])),
    smokeTest: { ...document.smokeTest, password: redact(document.smokeTest.password), mailboxToken: redact(document.smokeTest.mailboxToken) },
    accounts: (document.accounts || []).map((account) => ({ ...account, password: redact(account.password) })),
  }
}

// ---- Online probes --------------------------------------------------------

async function fetchWithTimeout(url, options = {}, timeoutMs = 15_000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

// Proves the stored endpoints/credentials actually work. Read-only: the only
// POSTs are a no-Origin probe (rejected before any side effect) and a login that
// mints a session without writing anything.
async function runProbes(document) {
  const checks = []
  const record = (name, ok, detail) => checks.push({ name, ok, detail })

  const { supabaseUrl, appBaseUrl } = document.project
  const anonKey = document.clientIdentifiers.supabaseAnonKey

  if (supabaseUrl && anonKey) {
    try {
      const response = await fetchWithTimeout(`${supabaseUrl}/auth/v1/health`, { headers: { apikey: anonKey } })
      record('Supabase auth health', response.ok, `${response.status} from ${supabaseUrl}/auth/v1/health`)
    } catch (error) {
      record('Supabase auth health', false, error.message)
    }
  } else {
    record('Supabase auth health', false, 'Supabase URL or anon key is missing')
  }

  if (appBaseUrl) {
    try {
      const response = await fetchWithTimeout(`${appBaseUrl}/api/auth/email-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'credentials-validate-probe', purpose: 'recovery', email: 'credentials@example.com' }),
      })
      record('Email-code endpoint reachable', response.status === 403 || response.status === 200,
        `${response.status} (a 403 origin rejection proves the endpoint is live without sending mail)`)
    } catch (error) {
      record('Email-code endpoint reachable', false, error.message)
    }
  }

  const realtimeUrl = document.endpoints.realtime
  if (/^wss?:\/\//i.test(realtimeUrl)) {
    const origin = realtimeUrl.replace(/^ws/, 'http').replace(/\/connection\/websocket.*$/, '')
    try {
      const response = await fetchWithTimeout(`${origin}/health`)
      record('Centrifugo /health reachable', response.ok, `${response.status} from ${origin}/health`)
    } catch (error) {
      record('Centrifugo /health reachable', false, error.message)
    }
  }

  // The strongest check: a stored login/signup account actually signs in.
  const account = (document.accounts || []).find((entry) => entry.email && !isPlaceholder(entry.password))
  if (account && supabaseUrl && anonKey) {
    try {
      const response = await fetchWithTimeout(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: account.email, password: account.password }),
      })
      const body = await response.json().catch(() => ({}))
      record('Stored login account signs in', response.ok && Boolean(body.access_token),
        `${response.status} for ${account.email} (session ${body.access_token ? 'issued' : 'not issued'})`)
    } catch (error) {
      record('Stored login account signs in', false, error.message)
    }
  }

  return checks
}

// ---- Commands -------------------------------------------------------------

function commandInit(args) {
  const write = args.has('--write')
  const env = loadEnv()
  const accounts = readDemoAccounts(ROOT)
  const smokePassword = crypto.randomBytes(18).toString('base64url')

  const document = buildCredentials({ env, accounts, environment: 'production', smokePassword })
  const report = validateCredentials(document)

  console.log(`[credentials] Built ${CREDENTIALS_FILE_NAME} (dry run).`)
  console.log(`[credentials] Present (smoke): ${report.smoke.present.join(', ') || '(none)'}`)
  console.log(`[credentials] Present (calling): ${report.calling.present.join(', ') || '(none)'}`)
  console.log(`[credentials] Accounts: ${report.accounts.present}/${report.accounts.total} usable`)
  if (report.pending.length) console.log(`[credentials] Pending (operator-supplied): ${report.pending.join(', ')}`)
  if (report.issues.length) for (const issue of report.issues) console.error(`[credentials] ISSUE ${issue}`)

  if (!write) {
    console.log('[credentials] Dry run — pass --write to seal and persist.')
    console.log(JSON.stringify(maskDocument(document), null, 2))
    return 0
  }

  const { key, created } = ensureVaultKey(ROOT, { create: true })
  if (created) console.log('[credentials] Generated CREDENTIAL_VAULT_KEY and appended it to .env.local (gitignored).')
  const { file, applied } = writeCredentials(document, { rootDir: ROOT, passphrase: key })
  console.log(`[credentials] Wrote ${path.relative(ROOT, file)} — AES-256-GCM, permissions: ${applied}.`)
  return report.issues.length ? 1 : 0
}

function commandShow(args) {
  const document = readCredentials({ rootDir: ROOT })
  if (!document) {
    console.error(`[credentials] ${CREDENTIALS_FILE_NAME} does not exist. Run: node scripts/credentials.mjs init --write`)
    return 1
  }
  console.log(JSON.stringify(maskDocument(document), null, 2))
  return 0
}

async function commandValidate(args) {
  const online = args.has('--online')
  const document = readCredentials({ rootDir: ROOT })
  if (!document) {
    console.error(`[credentials] ${CREDENTIALS_FILE_NAME} does not exist. Run: node scripts/credentials.mjs init --write`)
    return 1
  }
  const report = validateCredentials(document)

  console.log(`[credentials] Bundle: ${path.relative(ROOT, credentialsPath(ROOT))} (environment: ${document.environment})`)
  console.log(`[credentials] smoke gate   — ${report.smoke.ready ? 'READY' : 'INCOMPLETE'} · present ${report.smoke.present.length} · pending ${report.smoke.pending.length}`)
  if (report.smoke.pending.length) console.log(`[credentials]   pending: ${report.smoke.pending.join(', ')}`)
  console.log(`[credentials] calling gate — ${report.calling.ready ? 'READY' : 'INCOMPLETE'} · present ${report.calling.present.length} · pending ${report.calling.pending.length}`)
  if (report.calling.pending.length) console.log(`[credentials]   pending: ${report.calling.pending.join(', ')}`)
  console.log(`[credentials] accounts     — ${report.accounts.present}/${report.accounts.total} usable login/signup account(s)`)
  for (const issue of report.issues) console.error(`[credentials] ISSUE ${issue}`)

  let probesOk = true
  if (online) {
    const probes = await runProbes(document)
    console.log('[credentials] live probes')
    for (const probe of probes) {
      console.log(`[credentials]   ${probe.ok ? 'PASS' : 'FAIL'}  ${probe.name} — ${probe.detail}`)
      if (!probe.ok) probesOk = false
    }
  } else {
    console.log('[credentials] (run with --online to probe the live endpoints and sign in a stored account)')
  }

  return report.issues.length === 0 && probesOk ? 0 : 1
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  const args = new Set(rest)
  switch (command) {
    case 'init': return commandInit(args)
    case 'show': return commandShow(args)
    case 'validate': return commandValidate(args)
    default:
      console.error('Usage: node scripts/credentials.mjs <init [--write] | show | validate [--online]>')
      return 2
  }
}

const isDirectRun = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectRun) {
  main()
    .then((code) => { process.exitCode = code })
    .catch((error) => {
      console.error(`[credentials] Failed: ${error.message}`)
      process.exitCode = 1
    })
}
