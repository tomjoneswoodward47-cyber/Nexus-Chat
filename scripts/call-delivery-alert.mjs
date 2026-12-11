// Alert on failed incoming-call push deliveries.
//
// The delivery tracker (public.call_push_deliveries) records one row per device
// on every call-push attempt, with status 'queued' | 'sent' | 'failed'. Nothing
// yet watches the 'failed' rows, so a provider outage or a bad APNs/FCM
// credential would silently mean "calls ring nowhere" until a user complains.
// This script closes that gap: it queries the recent failures and POSTs a
// single vendor-neutral JSON alert to an operator-configured webhook, so it can
// be run on a schedule (cron / GitHub Actions / any monitor) and wired into
// whatever paging tool the operator uses.
//
// Usage:
//   node scripts/call-delivery-alert.mjs            # query + alert, if any
//   node scripts/call-delivery-alert.mjs --dry-run  # print the alert, never POST
//
// Env:
//   SUPABASE_DB_URL | SUPABASE_POOLER_URL   server-only Postgres connection
//   CALLING_ALERT_WEBHOOK_URL               where to POST the JSON alert
//   CALLING_ALERT_WINDOW_MINUTES            look-back window (default 15)
//   CALLING_ALERT_THRESHOLD                 failures that trigger an alert (default 1)
//
// Exit codes: 0 = no failures (or alert delivered), 1 = the alert could not be
// delivered (so a scheduler can retry / page on the job itself).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const { Client } = pg
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const DEFAULT_WINDOW_MINUTES = 15
export const DEFAULT_THRESHOLD = 1
// Larger windows/tip-of-funnel guards keep a misconfigured value from hammering
// the database or dumping an unbounded payload into a webhook.
const MAX_WINDOW_MINUTES = 24 * 60
const MAX_DELIVERIES_IN_PAYLOAD = 50

function toPositiveInt(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(parsed, max)
}

export function resolveWindowMinutes(env = {}) {
  return toPositiveInt(env.CALLING_ALERT_WINDOW_MINUTES, DEFAULT_WINDOW_MINUTES, MAX_WINDOW_MINUTES)
}

export function resolveThreshold(env = {}) {
  return toPositiveInt(env.CALLING_ALERT_THRESHOLD, DEFAULT_THRESHOLD)
}

// The connection string, env-only (pure, so it is trivially testable). The
// CLI resolves it against the .env files when this returns ''.
export function pickDbUrl(env = {}) {
  return String(env.SUPABASE_DB_URL || env.SUPABASE_POOLER_URL || '').trim()
}

function looksLocal(hostname) {
  return ['localhost', '127.0.0.1', '::1'].includes(hostname)
}

// Mirrors scripts/backup-supabase.js: Supabase's pooler certificate chain does
// not verify against Node's bundled CA store, so sslmode=require is honoured as
// "encrypt" unless the operator explicitly asked for verify-full.
export function buildClientConfig(url) {
  const parsed = new URL(url)
  const sslmode = (parsed.searchParams.get('sslmode') || '').toLowerCase()
  const isLocal = looksLocal(parsed.hostname)
  parsed.searchParams.delete('sslmode')
  const config = { connectionString: parsed.toString(), application_name: 'nexus-call-alert' }
  if (!isLocal) config.ssl = { rejectUnauthorized: sslmode === 'verify-full' }
  return config
}

function normalizeDelivery(row) {
  const at = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at
  return {
    id: row.id,
    callId: row.call_id,
    userId: row.user_id,
    platform: row.platform,
    providerId: row.provider_id,
    httpStatus: row.http_status,
    error: row.error,
    attempts: row.attempts,
    at,
  }
}

// Builds the alert body. Pure: takes the already-fetched rows and returns both
// the decision (`alert`) and the exact JSON that would be POSTed, so it can be
// asserted in tests and previewed with --dry-run.
export function buildAlert(deliveries = [], { windowMinutes, threshold, now = Date.now() } = {}) {
  const count = deliveries.length
  const plural = count === 1 ? 'delivery' : 'deliveries'
  return {
    alert: count >= threshold,
    payload: {
      source: 'nexus-calling',
      severity: 'error',
      summary: `${count} failed call-notification ${plural} in the last ${windowMinutes} min`,
      count,
      windowMinutes,
      threshold,
      generatedAt: new Date(now).toISOString(),
      // Cap the detail so a mass failure cannot produce a huge payload; the
      // count above still reflects the true number.
      deliveries: deliveries.slice(0, MAX_DELIVERIES_IN_PAYLOAD).map(normalizeDelivery),
      truncated: count > MAX_DELIVERIES_IN_PAYLOAD,
    },
  }
}

// POSTs the alert. Never throws: returns false when the webhook rejected or the
// request failed, so the caller can surface a non-zero exit.
export async function postAlert(webhookUrl, payload, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    return Boolean(response?.ok)
  } catch {
    return false
  }
}

async function queryRecentFailures(client, windowMinutes) {
  const { rows } = await client.query(
    `select id, call_id, user_id, platform, provider_id, http_status, error, attempts, created_at
       from public.call_push_deliveries
      where status = 'failed'
        and updated_at >= now() - make_interval(mins => $1::int)
      order by updated_at desc`,
    [windowMinutes],
  )
  return rows
}

// Reads SUPABASE_DB_URL out of the gitignored env files when it is not exported.
function resolveDbUrl(env) {
  const direct = pickDbUrl(env)
  if (direct) return direct
  for (const file of ['.env.local', '.env']) {
    const full = path.join(ROOT, file)
    if (!fs.existsSync(full)) continue
    for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*(SUPABASE_DB_URL|SUPABASE_POOLER_URL)\s*=\s*(.+?)\s*$/)
      if (match) return match[2].replace(/^["']|["']$/g, '')
    }
  }
  return ''
}

export async function main(env = process.env, { dryRun = false } = {}) {
  const windowMinutes = resolveWindowMinutes(env)
  const threshold = resolveThreshold(env)
  const webhookUrl = String(env.CALLING_ALERT_WEBHOOK_URL || '').trim()

  const dbUrl = resolveDbUrl(env)
  if (!dbUrl) {
    console.error('call-delivery-alert: SUPABASE_DB_URL is required (add it to .env.local).')
    return 1
  }

  const client = new Client(buildClientConfig(dbUrl))
  await client.connect()
  let failures
  try {
    failures = await queryRecentFailures(client, windowMinutes)
  } finally {
    await client.end()
  }

  const { alert, payload } = buildAlert(failures, { windowMinutes, threshold })

  if (!alert) {
    console.log(`call-delivery-alert: no failed deliveries in the last ${windowMinutes} min`)
    return 0
  }

  if (dryRun) {
    console.log(JSON.stringify(payload, null, 2))
    return 0
  }

  if (!webhookUrl) {
    console.error('call-delivery-alert: CALLING_ALERT_WEBHOOK_URL is not set; cannot deliver the alert.')
    console.error(payload.summary)
    return 1
  }

  const delivered = await postAlert(webhookUrl, payload)
  if (!delivered) {
    console.error(`call-delivery-alert: the webhook rejected the alert. ${payload.summary}`)
    return 1
  }
  console.log(`call-delivery-alert: alerted ${payload.summary}`)
  return 0
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main(process.env, { dryRun: process.argv.includes('--dry-run') })
    .then((code) => { process.exitCode = code })
    .catch((error) => {
      console.error(`call-delivery-alert failed: ${error.message}`)
      process.exitCode = 1
    })
}
