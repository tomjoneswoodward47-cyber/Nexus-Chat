// Backs the admin "Ensure database schema" action on the DB Schemas page.
//
// It applies the canonical, idempotent `docs/supabase-schema.sql` to the
// production database in one transaction (creating any missing tables,
// functions, policies and triggers), re-verifies the required objects, and
// then ensures the other provisioned provider (Cloudflare R2 storage). It is
// the privileged server-side equivalent of `npm run db:setup`, reachable from
// the Admin panel through /api/admin/schema with `action: 'ensure'`.
//
// The schema file ships with the function bundle (see `functions.includeFiles`
// in vercel.json); it is never read from an untrusted path or supplied by the
// browser.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SchemaRunnerError, createSchemaClient, runSchemaScript } from '../schemaRunner.js'
import { collectSchemaChecks } from '../../scripts/lib/supabase-schema.js'
import { ensureR2Bucket, isR2Configured } from '../r2.js'

export const SCHEMA_SOURCE = 'docs/supabase-schema.sql'
// The canonical schema is one idempotent ~145 KB file that legitimately exceeds
// the cap on hand-authored scripts, so the ensure action raises the limit.
export const ENSURE_MAX_SCRIPT_LENGTH = 500_000
const AUDIT_PREFIX = 'schema_ensure'

// Candidate locations for the bundled schema file. Vercel's `includeFiles`
// drops it beside the function with its project-relative path preserved, so
// `process.cwd()` is the canonical root; the others cover a local run and a
// bundle that flattens the directory.
export function schemaSqlCandidates(root = process.cwd()) {
  return [
    path.join(root, SCHEMA_SOURCE),
    path.join(root, '..', SCHEMA_SOURCE),
    fileURLToPath(new URL(`../../${SCHEMA_SOURCE}`, import.meta.url)),
  ]
}

export function readSchemaSql(candidates = schemaSqlCandidates()) {
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return { sql: fs.readFileSync(candidate, 'utf8'), path: candidate }
    } catch { /* try the next candidate */ }
  }
  throw new SchemaRunnerError(
    `The bundled schema file (${SCHEMA_SOURCE}) was not found on the server. Looked in: ${candidates.join(', ')}.`,
    { status: 503 },
  )
}

// Re-verifies the required tables, functions and auth triggers, reusing the
// exact contract behind `npm run db:verify` (scripts/lib/supabase-schema.js).
export async function verifySchemaObjects({ databaseUrl, createClient = createSchemaClient } = {}) {
  const client = await createClient(databaseUrl)
  try {
    if (typeof client.connect === 'function') await client.connect()
    return await collectSchemaChecks(client)
  } finally {
    try { await client.end() } catch { /* connection already gone */ }
  }
}

// Ensures the object-storage provider is provisioned. Non-fatal: a storage
// hiccup must never hide a successful schema apply.
export async function ensureStorage({ configured = isR2Configured(), ensureBucket = ensureR2Bucket } = {}) {
  if (!configured) {
    return { provider: 'cloudflare-r2', status: 'skipped', detail: 'R2 storage is not configured on the server.' }
  }
  try {
    return await ensureBucket()
  } catch (error) {
    return { provider: 'cloudflare-r2', status: 'error', detail: error?.message || 'Unknown error.' }
  }
}

function summarizeStatements(results = []) {
  const byCommand = {}
  for (const result of results) {
    const command = result.command || 'statement'
    byCommand[command] = (byCommand[command] || 0) + 1
  }
  return byCommand
}

// Applies, verifies and ensures in sequence. Dependencies are injectable so the
// flow is unit-testable without a live database.
export async function ensureSchema({
  databaseUrl,
  actorId,
  run = runSchemaScript,
  readSql = readSchemaSql,
  verify = verifySchemaObjects,
  storage = ensureStorage,
} = {}) {
  const { sql } = readSql()
  const runReport = await run({
    connectionString: databaseUrl,
    actorId,
    script: sql,
    maxLength: ENSURE_MAX_SCRIPT_LENGTH,
    auditPrefix: AUDIT_PREFIX,
  })
  const verification = await verify({ databaseUrl })
  const storageResult = await storage()
  return {
    ok: runReport.committed === true && verification.ok === true,
    providers: {
      supabase: {
        source: SCHEMA_SOURCE,
        statements: runReport.statementCount,
        statementsByCommand: summarizeStatements(runReport.results),
        durationMs: runReport.durationMs,
        auditLogged: runReport.auditLogged,
        verification,
      },
      storage: storageResult,
      appwrite: {
        provider: 'appwrite',
        status: 'n/a',
        detail: 'Appwrite is used for identity only; it has no database schema to provision.',
      },
    },
  }
}
