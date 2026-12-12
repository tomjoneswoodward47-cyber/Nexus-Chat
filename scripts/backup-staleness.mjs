#!/usr/bin/env node
// Alert when the newest logical database backup is older than the RPO window.
//
// The readiness gate already flags a stale dump (backup.recent), but nothing
// pages anyone: if a scheduled backup stops running — a revoked credential, a
// disabled workflow — the recovery point silently drifts. This script closes
// that gap: it inspects supabase/backups/ and, when the newest dump is older
// than BACKUP_MAX_AGE_DAYS (default 7), POSTs a single vendor-neutral JSON alert
// to the operator webhook, so it can run on a schedule alongside the backup.
//
// Usage:
//   node scripts/backup-staleness.mjs            # check + alert, if stale
//   node scripts/backup-staleness.mjs --dry-run  # print the alert, never POST
//
// Env:
//   BACKUP_MAX_AGE_DAYS            freshness window in days (default 7)
//   CALLING_ALERT_WEBHOOK_URL      where to POST the JSON alert
//   BACKUP_ALERT_WEBHOOK_URL       per-circuit override for the above
//   BACKUP_DUMP_ENTRIES            JSON [{file,mtimeMs}] to judge instead of the
//                                  local directory (CI artifact mode); unset to
//                                  read supabase/backups/
//
// Exit codes: 0 = fresh (or alert delivered), 1 = stale and the alert could not
// be delivered (so a scheduler can retry / page on the job itself).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildStaleAlert, newestEntry, postAlert, resolveMaxAgeDays } from './lib/backup-plan.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BACKUP_DIR = 'supabase/backups'

function readEntries(dir) {
  const full = path.join(ROOT, dir)
  if (!fs.existsSync(full)) return []
  return fs.readdirSync(full)
    .filter((file) => file.endsWith('.sql'))
    .map((file) => {
      let mtimeMs = 0
      try { mtimeMs = fs.statSync(path.join(full, file)).mtimeMs } catch { mtimeMs = 0 }
      return { file, mtimeMs }
    })
}

// Entries to judge: a CI artifact override (BACKUP_DUMP_ENTRIES, a JSON
// [{ file, mtimeMs }] array built from the newest uploaded dump artifacts) takes
// precedence over the local supabase/backups/ directory, so the same circuit runs
// on a schedule in GitHub Actions without an operator host. A malformed override
// is treated as "no backups" so the alert still fires loudly.
export function resolveEntries(env = {}, fromFs = () => readEntries(BACKUP_DIR)) {
  const raw = String(env.BACKUP_DUMP_ENTRIES ?? '').trim()
  if (!raw) return fromFs()
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((entry) => entry && typeof entry.file === 'string')
      .map((entry) => ({ file: entry.file, mtimeMs: Number(entry.mtimeMs) || 0 }))
  } catch {
    return []
  }
}

// Pure decision over an already-read directory listing (testable without fs).
export function evaluateEntries(entries = [], { env = {}, now = Date.now() } = {}) {
  const maxAgeDays = resolveMaxAgeDays(env)
  const newest = newestEntry(entries)
  return { newest, maxAgeDays, ...buildStaleAlert(newest, { maxAgeDays, now, dir: BACKUP_DIR }) }
}

export function evaluate(env = {}, now = Date.now()) {
  return evaluateEntries(resolveEntries(env), { env, now })
}

export async function main(env = process.env, { dryRun = false } = {}) {
  const { stale, payload } = evaluate(env)

  if (!stale) {
    console.log(`backup-staleness: newest backup is fresh (${payload.ageDays} day(s) old; limit ${payload.maxAgeDays})`)
    return 0
  }

  if (dryRun) {
    console.log(JSON.stringify(payload, null, 2))
    return 0
  }

  const webhookUrl = String(env.BACKUP_ALERT_WEBHOOK_URL || env.CALLING_ALERT_WEBHOOK_URL || '').trim()
  if (!webhookUrl) {
    console.error('backup-staleness: no webhook configured (set CALLING_ALERT_WEBHOOK_URL); cannot deliver the alert.')
    console.error(payload.summary)
    return 1
  }

  const delivered = await postAlert(webhookUrl, payload)
  if (!delivered) {
    console.error(`backup-staleness: the webhook rejected the alert. ${payload.summary}`)
    return 1
  }
  console.log(`backup-staleness: alerted — ${payload.summary}`)
  return 0
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main(process.env, { dryRun: process.argv.includes('--dry-run') })
    .then((code) => { process.exitCode = code })
    .catch((error) => {
      console.error(`backup-staleness failed: ${error.message}`)
      process.exitCode = 1
    })
}
