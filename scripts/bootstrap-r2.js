#!/usr/bin/env node
// Provisions the four R2_* values api/storage.js needs for the >2 MB presigned
// upload path, straight from the Cloudflare API:
//   1. resolve the account id (or reuse R2_ACCOUNT_ID / CLOUDFLARE_ACCOUNT_ID)
//   2. create the bucket if it is missing (idempotent)
//   3. mint a bucket-scoped R2 API token -> Access Key ID + Secret Access Key
//   4. write R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY /
//      R2_BUCKET_NAME into the gitignored .env.local (never .env.example).
//
// Run `npm run r2:bootstrap` with a Cloudflare API token exported, or run it
// with no token to drop empty R2_* placeholders into .env.local and fill them
// by hand.
//
// The bootstrap token needs, at minimum:
//   Account -> Workers R2 Storage  -> Edit   (list + create buckets)
//   Account -> Account API Tokens  -> Edit   (mint the bucket-scoped R2 token)
//   Account -> Account Settings    -> Read   (only to auto-detect the account id)
// Create it at https://dash.cloudflare.com/profile/api-tokens.
//
// The Access Key ID is the new token's id; the Secret Access Key is the SHA-256
// hex of the new token's value (Cloudflare's own derivation). Cloudflare returns
// that value once only, so it is written here immediately and never re-shown.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const API = 'https://api.cloudflare.com/client/v4'
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// Same precedence as scripts/generate-runtime-env.js so .env.local secrets win
// over the generated (mostly empty) .env.production.
const ENV_FILES = ['.env', '.env.production', '.env.local', '.env.production.local']
const TARGET_FILE = '.env.local'
const R2_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME']
const READ_GROUP = 'Workers R2 Storage Bucket Item Read'
const WRITE_GROUP = 'Workers R2 Storage Bucket Item Write'
// Documented read id, used only if the account's permission-group list omits it.
const READ_GROUP_FALLBACK = '6a018a9f2fc74eb6b293b0c548f38b39'

const args = process.argv.slice(2)
const hasFlag = (name) => args.includes(name)
const readOption = (name) => {
  const index = args.indexOf(name)
  const value = index === -1 ? '' : args[index + 1]
  return value && !value.startsWith('--') ? value : ''
}
const dryRun = hasFlag('--dry-run')
const force = hasFlag('--force')

function fail(message) {
  console.error(`[r2:bootstrap] ${message}`)
  process.exit(1)
}

function section(title) {
  console.log(`\n[r2:bootstrap] ${title}`)
}

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {}
  const values = {}
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    values[match[1]] = value
  }
  return values
}

function mergedEnv() {
  const values = {}
  for (const name of ENV_FILES) Object.assign(values, parseEnvFile(path.join(rootDir, name)))
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) values[key] = value
  }
  return values
}

function formatValue(value) {
  const text = String(value ?? '')
  if (!text) return ''
  if (/^[A-Za-z0-9_./:+-]+$/.test(text)) return text
  return JSON.stringify(text)
}

function mask(secret) {
  const text = String(secret || '')
  if (text.length <= 8) return '****'
  return `${text.slice(0, 4)}...${text.slice(-4)}`
}

// In-place upsert: existing `KEY=` lines are rewritten, missing keys are
// appended under a managed header. Comments and unrelated lines are preserved.
function upsertEnvValues(updates) {
  const file = path.join(rootDir, TARGET_FILE)
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const remaining = { ...updates }
  const lines = text.length ? text.split(/\r?\n/) : []
  const rendered = lines.map((line) => {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=/)
    if (!match || !(match[1] in remaining)) return line
    const key = match[1]
    const value = remaining[key]
    delete remaining[key]
    return `${key}=${formatValue(value)}`
  })
  const missing = Object.keys(remaining)
  if (missing.length) {
    if (rendered.length && rendered[rendered.length - 1] !== '') rendered.push('')
    rendered.push('# Cloudflare R2 object storage (managed by scripts/bootstrap-r2.js)')
    for (const key of missing) rendered.push(`${key}=${formatValue(remaining[key])}`)
  }
  if (!dryRun) fs.writeFileSync(file, `${rendered.join('\n').replace(/\n+$/, '')}\n`, 'utf8')
  return file
}

async function cf(token, method, endpoint, body) {
  const response = await fetch(`${API}${endpoint}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  let payload = null
  try { payload = await response.json() } catch { payload = null }
  if (!response.ok || payload?.success === false) {
    const detail = payload?.errors?.map((error) => `${error.code} ${error.message}`).join('; ')
    throw new Error(`${method} ${endpoint} failed: ${detail || `HTTP ${response.status}`}`)
  }
  return payload?.result
}

function printHelp() {
  console.log(`Usage: npm run r2:bootstrap [-- --force --dry-run --account <id> --bucket <name>]

  No CLOUDFLARE_API_TOKEN   write empty R2_* placeholders into .env.local
  With CLOUDFLARE_API_TOKEN ensure bucket + mint bucket-scoped R2 credentials
  --account <id>            account id (else R2_ACCOUNT_ID / CLOUDFLARE_ACCOUNT_ID)
  --bucket <name>           bucket name (else R2_BUCKET_NAME, default nexuschat)
  --force                   mint a new token even if R2 keys already exist
  --dry-run                 report actions without creating or writing anything`)
}

async function provision() {
  const env = mergedEnv()
  const token = (env.CLOUDFLARE_API_TOKEN || env.CF_API_TOKEN || '').trim()
  const bucket = (readOption('--bucket') || env.R2_BUCKET_NAME || 'nexuschat').trim()
  const alreadyConfigured = Boolean((env.R2_ACCESS_KEY_ID || '').trim() && (env.R2_SECRET_ACCESS_KEY || '').trim())

  // No token: drop placeholders so .env.local is ready to be filled by hand.
  if (!token) {
    const placeholders = Object.fromEntries(R2_KEYS.map((key) => [key, env[key] || (key === 'R2_BUCKET_NAME' ? bucket : '')]))
    const file = upsertEnvValues(placeholders)
    section('No CLOUDFLARE_API_TOKEN found — wrote R2 placeholders instead.')
    console.log(`  ${path.relative(rootDir, file)} now carries: ${R2_KEYS.join(', ')}`)
    console.log('  Fill them from Cloudflare, or export a bootstrap token and re-run:')
    console.log('    $env:CLOUDFLARE_API_TOKEN = "cfut_..."   # PowerShell')
    console.log('    npm run r2:bootstrap')
    console.log('\n  Bootstrap token permissions: Workers R2 Storage: Edit + Account API Tokens: Edit')
    console.log('  (+ Account Settings: Read only to auto-detect the account id).')
    console.log('  Create one at https://dash.cloudflare.com/profile/api-tokens')
    console.log('\n  Ignore this message if the R2_* keys above are already correct.')
    return
  }

  // Resolve the account id.
  let account = (readOption('--account') || env.R2_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim()

  section('Checking the bootstrap token')
  await cf(token, 'GET', '/user/tokens/verify')
    .then(() => console.log('  Token is active.'))
    .catch((error) => console.log(`  Not a user token (${error.message}); continuing.`))

  if (!account) {
    const accounts = await cf(token, 'GET', '/accounts')
    const list = Array.isArray(accounts) ? accounts.filter((entry) => entry?.id) : []
    if (list.length === 1) {
      account = list[0].id
      console.log(`  Auto-detected account id ${account}.`)
    } else if (list.length === 0) {
      fail('This token sees no accounts. Set R2_ACCOUNT_ID or CLOUDFLARE_ACCOUNT_ID.')
    } else {
      fail(`This token sees ${list.length} accounts. Set R2_ACCOUNT_ID or CLOUDFLARE_ACCOUNT_ID to choose one.`)
    }
  }

  // Ensure the bucket exists (idempotent).
  section(`Ensuring bucket "${bucket}"`)
  const bucketList = await cf(token, 'GET', `/accounts/${account}/r2/buckets`)
  const bucketExists = Boolean((bucketList?.buckets || []).some((entry) => entry?.name === bucket))
  if (bucketExists) {
    console.log('  Bucket already exists.')
  } else if (dryRun) {
    console.log('  [dry-run] Would create the bucket.')
  } else {
    await cf(token, 'POST', `/accounts/${account}/r2/buckets`, { name: bucket })
    console.log('  Bucket created.')
  }

  // Resolve the bucket-scoped permission groups.
  section('Resolving R2 permission groups')
  const groups = await cf(token, 'GET', `/accounts/${account}/tokens/permission_groups`)
  const findGroup = (name) => (groups || []).find((group) => group?.name === name)
  const readGroup = findGroup(READ_GROUP) || { id: READ_GROUP_FALLBACK, name: READ_GROUP }
  const writeGroup = findGroup(WRITE_GROUP)
  if (!writeGroup) {
    fail(`Could not resolve "${WRITE_GROUP}" for this account. Does the bootstrap token have Workers R2 Storage: Edit?`)
  }
  console.log(`  ${readGroup.name} -> ${readGroup.id}`)
  console.log(`  ${writeGroup.name} -> ${writeGroup.id}`)

  // Mint the bucket-scoped token + write .env.local.
  const updates = { R2_ACCOUNT_ID: account, R2_BUCKET_NAME: bucket }
  let minted = false

  if (alreadyConfigured && !force) {
    section('R2 credentials already present in the environment')
    console.log('  Keeping the existing Access Key ID / Secret Access Key (pass --force to mint a new token).')
  } else if (dryRun) {
    section('[dry-run] Would create a bucket-scoped R2 token and write the R2_* keys.')
  } else {
    section('Creating a bucket-scoped R2 token')
    const name = `welcome-hub-r2-${bucket}-${new Date().toISOString().replace(/[:.]/g, '-')}`
    const created = await cf(token, 'POST', `/accounts/${account}/tokens`, {
      name,
      policies: [{
        effect: 'allow',
        resources: { [`com.cloudflare.edge.r2.bucket.${account}_default_${bucket}`]: '*' },
        permission_groups: [readGroup, writeGroup].map((group) => ({ id: group.id, name: group.name })),
      }],
    })
    const accessKeyId = created?.id || ''
    const secretAccessKey = created?.value ? crypto.createHash('sha256').update(created.value).digest('hex') : ''
    if (!accessKeyId || !secretAccessKey) {
      fail('Cloudflare did not return a token id/value; nothing was written.')
    }
    updates.R2_ACCESS_KEY_ID = accessKeyId
    updates.R2_SECRET_ACCESS_KEY = secretAccessKey
    minted = true
    console.log(`  Access Key ID     ${accessKeyId}`)
  }

  if (!dryRun) {
    const file = upsertEnvValues(updates)
    section(`Wrote ${path.relative(rootDir, file)}`)
    console.log(`  keys: ${Object.keys(updates).join(', ')}`)
  }
  if (minted) {
    console.log(`  Secret Access Key ${mask(updates.R2_SECRET_ACCESS_KEY)} stored above — Cloudflare never shows it again.`)
  }
  console.log('\nNext: npm run env:validate   (validates the R2 group against .env.local)')
}

if (hasFlag('--help') || hasFlag('-h')) {
  printHelp()
  process.exit(0)
}

if (typeof fetch !== 'function') {
  fail('This script needs Node 18+ (global fetch is unavailable).')
}

provision().catch((error) => fail(error?.message || String(error)))
