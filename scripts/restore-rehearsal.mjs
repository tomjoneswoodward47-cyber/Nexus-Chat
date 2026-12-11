#!/usr/bin/env node
// Rehearse a restore WITHOUT touching a database.
//
// A dump that nobody has ever verified is not a backup. This script checks that
// a logical dump is byte-consistent (its sha256 sidecar matches the file) and
// replay-shaped (begin/commit wrapper present, insert statements present), so a
// scheduled job can prove the last backup is restorable before anyone needs it.
// It never connects to Postgres and never writes to the database.
//
// Usage:
//   node scripts/restore-rehearsal.mjs                 # newest dump in supabase/backups/
//   node scripts/restore-rehearsal.mjs --file=supabase/backups/<stamp>_public_data.sql
//   node scripts/restore-rehearsal.mjs --json
//
// Exit codes: 0 = the dump is restorable-shaped, 1 = it is not.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { newestEntry, verifyDump } from './lib/backup-plan.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BACKUP_DIR = path.join(ROOT, 'supabase', 'backups')

function parseArgs(argv) {
  const options = { file: '', json: false }
  for (const arg of argv) {
    const [flag, value] = arg.split('=')
    if (flag === '--file' && value) options.file = value
    else if (flag === '--json') options.json = true
  }
  return options
}

function resolveTarget(file) {
  if (file) return path.isAbsolute(file) ? file : path.join(ROOT, file)
  if (!fs.existsSync(BACKUP_DIR)) return ''
  const entries = fs.readdirSync(BACKUP_DIR)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => {
      let mtimeMs = 0
      try { mtimeMs = fs.statSync(path.join(BACKUP_DIR, name)).mtimeMs } catch { mtimeMs = 0 }
      return { file: name, mtimeMs }
    })
  const newest = newestEntry(entries)
  return newest ? path.join(BACKUP_DIR, newest.file) : ''
}

// Reads the dump + its sidecar and verifies them. Exported so a test can run it
// against a fixture without spawning the CLI.
export function rehearse(filePath) {
  const content = fs.readFileSync(filePath, 'utf8')
  const sidecarPath = `${filePath}.sha256`
  const sidecarText = fs.existsSync(sidecarPath) ? fs.readFileSync(sidecarPath, 'utf8') : null
  return verifyDump(content, { sidecarText })
}

export function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv)
  const target = resolveTarget(options.file)
  if (!target || !fs.existsSync(target)) {
    console.error('restore-rehearsal: no dump found. Run `npm run backup` first, or pass --file=<path>.')
    return 1
  }

  const result = rehearse(target)
  const relative = path.relative(ROOT, target)

  if (options.json) {
    console.log(JSON.stringify({ file: relative, ...result }, null, 2))
    return result.ok ? 0 : 1
  }

  console.log(`restore-rehearsal: ${relative}`)
  console.log(`  sha256:  ${result.computedSha}`)
  console.log(`  tables:  ${result.summary.tables} | inserts: ${result.summary.inserts}`)
  console.log(`  wrapper: begin=${result.summary.hasBegin} commit=${result.summary.hasCommit} replication_role=${result.summary.hasReplicationRole}`)
  if (result.ok) {
    console.log('  RESULT:  restorable (byte-consistent, replay-shaped)')
  } else {
    for (const problem of result.problems) console.error(`  PROBLEM: ${problem}`)
  }
  return result.ok ? 0 : 1
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  process.exitCode = main()
}
