// Pure helpers for the backup & disaster-recovery circuit.
//
// Used by scripts/backup-supabase.js (sha256 sidecar + retention pruning),
// scripts/backup-staleness.mjs (staleness -> webhook alert) and
// scripts/restore-rehearsal.mjs (verify a dump without touching a database).
// Everything here is side-effect free so it can be asserted in tests without a
// live project.

import { createHash } from 'node:crypto'

export const DEFAULT_MAX_AGE_DAYS = 7
// Upper bound so a misconfigured value cannot disable the staleness alert.
const MAX_MAX_AGE_DAYS = 365
const DAY_MS = 24 * 60 * 60 * 1000

function toPositiveInt(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(parsed, max)
}

export function resolveMaxAgeDays(env = {}) {
  return toPositiveInt(env.BACKUP_MAX_AGE_DAYS, DEFAULT_MAX_AGE_DAYS, MAX_MAX_AGE_DAYS)
}

export function sha256(content) {
  return createHash('sha256').update(content).digest('hex')
}

export function isDumpFile(name = '') {
  return typeof name === 'string' && name.endsWith('.sql')
}

export function isSidecarFile(name = '') {
  return typeof name === 'string' && name.endsWith('.sql.sha256')
}

// Dump filenames are ISO timestamps, so a lexical sort is chronological.
export function pickDumpFiles(files = []) {
  return files.filter(isDumpFile).sort()
}

// entries: [{ file, mtimeMs }] -> the most recently modified, or null.
export function newestEntry(entries = []) {
  if (!entries.length) return null
  return entries.reduce((newest, entry) => (entry.mtimeMs >= newest.mtimeMs ? entry : newest))
}

export function ageDays(entry, now = Date.now()) {
  return (now - entry.mtimeMs) / DAY_MS
}

// Builds the staleness decision (`stale`) and the exact JSON alert body, so it
// can be asserted in tests and previewed with --dry-run.
export function buildStaleAlert(entry, { maxAgeDays = DEFAULT_MAX_AGE_DAYS, now = Date.now(), dir = 'supabase/backups' } = {}) {
  const age = entry ? ageDays(entry, now) : null
  const stale = entry ? age > maxAgeDays : true
  const rounded = age === null ? null : Math.round(age * 10) / 10
  const summary = entry
    ? `newest database backup (${entry.file}) is ${rounded} day(s) old; limit is ${maxAgeDays}`
    : `no database backup found in ${dir}; limit is ${maxAgeDays} day(s)`
  return {
    stale,
    payload: {
      source: 'nexus-backup',
      severity: 'warning',
      summary,
      newestFile: entry ? entry.file : null,
      ageDays: rounded,
      maxAgeDays,
      generatedAt: new Date(now).toISOString(),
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

// Keeps the newest `keep` dumps and returns the older dump files plus their
// sha256 sidecars, so the caller can delete them.
export function selectPrunable(files = [], keep = 0) {
  if (!Number.isFinite(keep) || keep <= 0) return []
  const dumps = pickDumpFiles(files)
  const drop = dumps.slice(0, Math.max(0, dumps.length - keep))
  return drop.flatMap((file) => [file, `${file}.sha256`])
}

// "abcdef…  <filename>" (sha256sum format) -> 64-char hex, or null.
export function parseSha256Sidecar(text = '') {
  const match = String(text).trim().match(/^([0-9a-f]{64})(?:\s|$)/i)
  return match ? match[1].toLowerCase() : null
}

// Structural summary of a dump, used by the restore rehearsal.
export function summarizeDump(sql = '') {
  const inserts = (sql.match(/^insert into /gim) || []).length
  const tables = new Set()
  const tableLine = /^-- (.+?) \(\d+ rows?\)\s*$/gm
  let match
  while ((match = tableLine.exec(sql)) !== null) tables.add(match[1])
  return {
    inserts,
    tables: tables.size,
    hasBegin: /\bbegin;/i.test(sql),
    hasCommit: /\bcommit;/i.test(sql),
    hasReplicationRole: /session_replication_role\s*=\s*replica/i.test(sql),
  }
}

// Verifies a dump's bytes against an expected / sidecar checksum and checks that
// it is replay-shaped. Returns { ok, computedSha, expectedSha, summary, problems }.
export function verifyDump(content = '', { expectedSha = null, sidecarText = null } = {}) {
  const computedSha = sha256(content)
  const sidecarSha = sidecarText ? parseSha256Sidecar(sidecarText) : null
  const wanted = (expectedSha || sidecarSha || '').toLowerCase() || null
  const summary = summarizeDump(content)
  const problems = []
  if (!content.trim()) problems.push('dump is empty')
  if (sidecarText && !sidecarSha) problems.push('sha256 sidecar is unreadable')
  if (wanted && wanted !== computedSha) {
    problems.push(`checksum mismatch (expected ${wanted.slice(0, 12)}…, computed ${computedSha.slice(0, 12)}…)`)
  }
  if (!summary.hasBegin || !summary.hasCommit) problems.push('dump is missing the begin/commit transaction wrapper')
  if (summary.inserts === 0) problems.push('dump contains no insert statements')
  return { ok: problems.length === 0, computedSha, expectedSha: wanted, summary, problems }
}
