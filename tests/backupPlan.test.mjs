import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_MAX_AGE_DAYS,
  ageDays,
  buildStaleAlert,
  isDumpFile,
  isSidecarFile,
  newestEntry,
  parseSha256Sidecar,
  pickDumpFiles,
  postAlert,
  resolveMaxAgeDays,
  selectPrunable,
  sha256,
  summarizeDump,
  verifyDump,
} from '../scripts/lib/backup-plan.js'
import { evaluateEntries, resolveEntries } from '../scripts/backup-staleness.mjs'
import { rehearse } from '../scripts/restore-rehearsal.mjs'

const DAY = 24 * 60 * 60 * 1000

const SAMPLE_DUMP = [
  '-- Nexus logical backup: public schema data',
  'set session_replication_role = replica;',
  'begin;',
  '',
  '-- profiles (2 rows)',
  "insert into public.profiles select * from jsonb_populate_record(null::public.profiles, '{\"id\":\"1\"}');",
  "insert into public.profiles select * from jsonb_populate_record(null::public.profiles, '{\"id\":\"2\"}');",
  '',
  'commit;',
  'set session_replication_role = origin;',
  '',
].join('\n')

test('the freshness window defaults to 7 days and honours a valid override', () => {
  assert.equal(resolveMaxAgeDays({}), DEFAULT_MAX_AGE_DAYS)
  assert.equal(resolveMaxAgeDays({ BACKUP_MAX_AGE_DAYS: '30' }), 30)
})

test('the freshness window clamps and ignores invalid input', () => {
  assert.equal(resolveMaxAgeDays({ BACKUP_MAX_AGE_DAYS: '999999' }), 365)
  assert.equal(resolveMaxAgeDays({ BACKUP_MAX_AGE_DAYS: '0' }), DEFAULT_MAX_AGE_DAYS)
  assert.equal(resolveMaxAgeDays({ BACKUP_MAX_AGE_DAYS: 'nope' }), DEFAULT_MAX_AGE_DAYS)
})

test('dump and sidecar filenames are recognised, others are not', () => {
  assert.equal(isDumpFile('2026-12-11T00-00-00-000Z_public_data.sql'), true)
  assert.equal(isDumpFile('notes.txt'), false)
  assert.equal(isSidecarFile('x_public_data.sql.sha256'), true)
  assert.equal(isSidecarFile('x_public_data.sql'), false)
})

test('pickDumpFiles keeps only dumps, in chronological order', () => {
  const files = ['b_public_data.sql', 'a_public_data.sql', 'readme.txt', 'c_public_data.sql.sha256']
  assert.deepEqual(pickDumpFiles(files), ['a_public_data.sql', 'b_public_data.sql'])
})

test('newestEntry selects the most recently modified dump', () => {
  assert.equal(newestEntry([]), null)
  const older = { file: 'a.sql', mtimeMs: 100 }
  const newer = { file: 'b.sql', mtimeMs: 200 }
  assert.equal(newestEntry([older, newer]).file, 'b.sql')
})

test('ageDays converts an mtime into whole-day age', () => {
  const now = 10 * DAY
  assert.equal(ageDays({ file: 'a.sql', mtimeMs: now - 2 * DAY }, now), 2)
})

test('buildStaleAlert reports missing, stale, and fresh states', () => {
  const now = 100 * DAY
  const missing = buildStaleAlert(null, { now })
  assert.equal(missing.stale, true)
  assert.equal(missing.payload.newestFile, null)
  assert.equal(missing.payload.ageDays, null)

  const stale = buildStaleAlert({ file: 'a.sql', mtimeMs: now - 40 * DAY }, { maxAgeDays: 7, now })
  assert.equal(stale.stale, true)
  assert.equal(stale.payload.ageDays, 40)
  assert.match(stale.payload.summary, /40 day/)

  const fresh = buildStaleAlert({ file: 'a.sql', mtimeMs: now - 1 * DAY }, { maxAgeDays: 7, now })
  assert.equal(fresh.stale, false)
})

test('evaluateEntries drives the staleness decision from entries + env', () => {
  const now = 100 * DAY
  const fresh = [{ file: 'a.sql', mtimeMs: now - DAY }]
  assert.equal(evaluateEntries(fresh, { env: {}, now }).stale, false)

  const old = [{ file: 'a.sql', mtimeMs: now - 40 * DAY }]
  const stale = evaluateEntries(old, { env: {}, now })
  assert.equal(stale.stale, true)
  assert.equal(stale.payload.maxAgeDays, 7)
  assert.equal(stale.payload.newestFile, 'a.sql')

  assert.equal(evaluateEntries([], { env: {}, now }).stale, true)
})

test('resolveEntries honours the CI artifact override without touching the disk', () => {
  const override = JSON.stringify([{ file: 'supabase-data-backup-1.sql', mtimeMs: 1000 }])
  const noFs = () => { throw new Error('must not read the filesystem') }
  assert.deepEqual(resolveEntries({ BACKUP_DUMP_ENTRIES: override }, noFs), [
    { file: 'supabase-data-backup-1.sql', mtimeMs: 1000 },
  ])
})

test('resolveEntries treats empty and malformed overrides as no backups', () => {
  const noFs = () => { throw new Error('must not read the filesystem') }
  assert.deepEqual(resolveEntries({ BACKUP_DUMP_ENTRIES: '[]' }, noFs), [])
  assert.deepEqual(resolveEntries({ BACKUP_DUMP_ENTRIES: 'not-json' }, noFs), [])
  assert.deepEqual(resolveEntries({ BACKUP_DUMP_ENTRIES: '{"file":"a.sql"}' }, noFs), [])
})

test('resolveEntries falls back to the filesystem when no override is set', () => {
  const fallback = [{ file: 'x.sql', mtimeMs: 5 }]
  assert.deepEqual(resolveEntries({}, () => fallback), fallback)
})

test('selectPrunable keeps the newest dumps and returns the older ones with sidecars', () => {
  const files = ['d1_public_data.sql', 'd2_public_data.sql', 'd3_public_data.sql']
  assert.deepEqual(selectPrunable(files, 2), ['d1_public_data.sql', 'd1_public_data.sql.sha256'])
  assert.deepEqual(selectPrunable(files, 3), [])
  assert.deepEqual(selectPrunable(files, 0), [])
})

test('parseSha256Sidecar reads the hex digest and rejects junk', () => {
  const hex = sha256('hello')
  assert.equal(parseSha256Sidecar(`${hex}  dump.sql`), hex)
  assert.equal(parseSha256Sidecar(hex.toUpperCase()), hex)
  assert.equal(parseSha256Sidecar('not a checksum'), null)
})

test('sha256 matches a known vector', () => {
  assert.equal(sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
})

test('summarizeDump recognises the replay structure', () => {
  const summary = summarizeDump(SAMPLE_DUMP)
  assert.equal(summary.tables, 1)
  assert.equal(summary.inserts, 2)
  assert.equal(summary.hasBegin, true)
  assert.equal(summary.hasCommit, true)
  assert.equal(summary.hasReplicationRole, true)
})

test('verifyDump accepts a byte-consistent, replay-shaped dump', () => {
  const sidecarText = `${sha256(SAMPLE_DUMP)}  dump.sql\n`
  const result = verifyDump(SAMPLE_DUMP, { sidecarText })
  assert.equal(result.ok, true)
  assert.equal(result.expectedSha, sha256(SAMPLE_DUMP))
  assert.deepEqual(result.problems, [])
})

test('verifyDump rejects a checksum mismatch and an empty dump', () => {
  const mismatched = verifyDump(SAMPLE_DUMP, { expectedSha: sha256('other') })
  assert.equal(mismatched.ok, false)
  assert.ok(mismatched.problems.some((problem) => /checksum mismatch/.test(problem)))

  const empty = verifyDump('', {})
  assert.equal(empty.ok, false)
  assert.ok(empty.problems.some((problem) => /empty/.test(problem)))
})

test('postAlert reports success and failure without throwing', async () => {
  const payload = { hello: 'world' }
  assert.equal(await postAlert('https://hook', payload, async () => ({ ok: true })), true)
  assert.equal(await postAlert('https://hook', payload, async () => ({ ok: false })), false)
  assert.equal(await postAlert('https://hook', payload, async () => { throw new Error('boom') }), false)
})

test('rehearse verifies a dump against its sidecar on disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-backup-'))
  try {
    const dump = path.join(dir, '2026-12-11T00-00-00-000Z_public_data.sql')
    fs.writeFileSync(dump, SAMPLE_DUMP)
    fs.writeFileSync(`${dump}.sha256`, `${sha256(SAMPLE_DUMP)}  ${path.basename(dump)}\n`)
    assert.equal(rehearse(dump).ok, true)

    // Tampering with the dump must break the rehearsal.
    fs.appendFileSync(dump, '-- tampered\n')
    const tampered = rehearse(dump)
    assert.equal(tampered.ok, false)
    assert.ok(tampered.problems.some((problem) => /checksum mismatch/.test(problem)))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
