// Runs an administrator-authored SQL script against the production database
// behind the admin "DB Schemas" page.
//
// The whole script executes inside ONE database transaction with a statement
// timeout, so a script either commits completely or rolls the database back to
// exactly what it was before. A transaction-scoped advisory lock serialises two
// admins running a script at the same time, and the statement timeout makes a
// runaway query fail fast (and roll back) rather than pin a connection.
//
// node-postgres runs a multi-statement simple query and returns one result
// object per statement, so the runner reports a statement-by-statement summary
// and any rows a statement produced.

const ADVISORY_LOCK_KEY = 'nexus-chat-schema-run'
const ROW_LIMIT = 200

export const MAX_SCRIPT_LENGTH = 100_000

export class SchemaRunnerError extends Error {
  constructor(message, { status = 500, report = null } = {}) {
    super(message)
    this.name = 'SchemaRunnerError'
    this.status = status
    this.report = report
  }
}

// Parses and normalises the connection string the same way the RLS maintenance
// runner does, but keeps the application name distinct in server logs.
export function schemaClientConfig(connectionString) {
  if (!connectionString) throw new SchemaRunnerError('SUPABASE_DB_URL is not configured on the server.', { status: 503 })
  let parsed
  try {
    parsed = new URL(connectionString)
  } catch {
    throw new SchemaRunnerError('SUPABASE_DB_URL is not a valid connection URL.', { status: 503 })
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new SchemaRunnerError('SUPABASE_DB_URL must be a PostgreSQL connection URL.', { status: 503 })
  }
  const sslmode = (parsed.searchParams.get('sslmode') || '').toLowerCase()
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)
  parsed.searchParams.delete('sslmode')
  const config = { connectionString: parsed.toString(), application_name: 'nexus-schema-run' }
  if (!isLocal) config.ssl = { rejectUnauthorized: sslmode === 'verify-full' }
  return config
}

export async function createSchemaClient(connectionString) {
  const { Client } = await import('pg')
  return new Client(schemaClientConfig(connectionString))
}

// A single result object (one statement) or an array of them (many statements)
// is normalised to a uniform list.
export function normalizeResults(raw) {
  const list = Array.isArray(raw) ? raw : [raw]
  return list
    .filter(Boolean)
    .map((result) => ({
      command: result.command || 'statement',
      rowCount: typeof result.rowCount === 'number' ? result.rowCount : null,
      rows: Array.isArray(result.rows) ? result.rows : [],
    }))
}

export function assertRunnable(script, maxLength = MAX_SCRIPT_LENGTH) {
  const text = String(script || '')
  if (!text.trim()) throw new SchemaRunnerError('The script is empty.', { status: 400 })
  if (text.length > maxLength) {
    throw new SchemaRunnerError(`The script is too large (limit ${maxLength} characters).`, { status: 413 })
  }
  return text
}

async function writeAuditLog(client, { actorId, success, report, error, prefix = 'schema_script' }) {
  const details = {
    statement_count: report.statementCount,
    committed: report.committed,
    duration_ms: report.durationMs,
    error: success ? null : (error?.message || 'unknown'),
    started_at: report.startedAt,
    finished_at: report.finishedAt,
  }
  await client.query(
    `insert into public.admin_audit_log (actor_id, action, target_user_id, details)
     values ($1, $2, null, $3::jsonb)`,
    [actorId, success ? `${prefix}.succeeded` : `${prefix}.failed`, JSON.stringify(details)],
  )
}

export async function runSchemaScript({ connectionString, actorId, script, client: providedClient, maxLength = MAX_SCRIPT_LENGTH, auditPrefix = 'schema_script' } = {}) {
  const text = assertRunnable(script, maxLength)
  const startedAt = new Date().toISOString()
  const startedMs = Date.now()
  const report = {
    startedAt,
    finishedAt: null,
    statementCount: 0,
    results: [],
    rows: [],
    durationMs: 0,
    committed: false,
    auditLogged: false,
  }

  const ownsClient = !providedClient
  const client = providedClient || await createSchemaClient(connectionString)
  let failure = null

  try {
    if (ownsClient) await client.connect()
    await client.query('begin')
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [ADVISORY_LOCK_KEY])
    await client.query("set local statement_timeout = '60s'")

    const raw = await client.query(text)
    const results = normalizeResults(raw)
    report.statementCount = results.length
    report.results = results.map(({ command, rowCount }) => ({ command, rowCount }))
    report.rows = results.flatMap((result) => result.rows).slice(0, ROW_LIMIT)

    await client.query('commit')
    report.committed = true
  } catch (error) {
    failure = error
    try {
      await client.query('rollback')
    } catch (rollbackError) {
      console.error('Schema script rollback failed', rollbackError)
    }
    report.committed = false
  }

  report.durationMs = Date.now() - startedMs
  report.finishedAt = new Date().toISOString()

  // The audit row is written on a fresh statement so a rolled-back script is
  // still recorded; it never shares the script's rollback boundary.
  try {
    await writeAuditLog(client, { actorId, success: !failure, report, error: failure, prefix: auditPrefix })
    report.auditLogged = true
  } catch (auditError) {
    report.auditError = auditError.message
    console.error('Schema script audit log failed', auditError)
  }

  if (ownsClient) {
    try {
      await client.end()
    } catch (endError) {
      console.error('Schema script connection close failed', endError)
    }
  }

  if (failure) {
    if (failure instanceof SchemaRunnerError) {
      failure.report = report
      throw failure
    }
    throw new SchemaRunnerError(failure.message || 'The schema script failed.', { status: failure.status || 500, report })
  }

  return report
}
