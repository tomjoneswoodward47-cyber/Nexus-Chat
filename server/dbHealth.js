// Read-only database health metrics for the admin "DB Maintenance" page.
//
// Every metric is a cheap catalogue/statistics read issued through the server's
// privileged connection (SUPABASE_DB_URL). Nothing here mutates the database.

import { maintenanceClientConfig } from './rlsPolicyMaintenance.js'

const TABLE_LIMIT = 50

export class DbHealthError extends Error {
  constructor(message, { status = 500 } = {}) {
    super(message)
    this.name = 'DbHealthError'
    this.status = status
  }
}

function healthClientConfig(connectionString) {
  if (!connectionString) throw new DbHealthError('SUPABASE_DB_URL is not configured on the server.', { status: 503 })
  return { ...maintenanceClientConfig(connectionString), application_name: 'nexus-db-health' }
}

export async function createHealthClient(connectionString) {
  const { Client } = await import('pg')
  return new Client(healthClientConfig(connectionString))
}

export async function getDatabaseHealth({ connectionString, client: providedClient } = {}) {
  const ownsClient = !providedClient
  const client = providedClient || await createHealthClient(connectionString)
  try {
    if (ownsClient) await client.connect()

    const { rows: sizeRows } = await client.query('select pg_database_size(current_database())::bigint as bytes')
    const { rows: connectionRows } = await client.query(
      'select count(*)::int as count from pg_stat_activity where datname = current_database()',
    )
    const { rows: versionRows } = await client.query("select current_setting('server_version') as version")
    const { rows: tableRows } = await client.query(
      `select relname as name, coalesce(n_live_tup, 0)::bigint as rows
         from pg_stat_user_tables
        order by n_live_tup desc nulls last, relname asc
        limit $1`,
      [TABLE_LIMIT],
    )

    return {
      databaseSizeBytes: Number(sizeRows[0]?.bytes ?? 0),
      connectionCount: Number(connectionRows[0]?.count ?? 0),
      serverVersion: versionRows[0]?.version ? `PostgreSQL ${versionRows[0].version}` : 'unknown',
      tables: tableRows.map((row) => ({ name: row.name, rows: Number(row.rows ?? 0) })),
      sampledAt: new Date().toISOString(),
    }
  } finally {
    if (ownsClient) {
      try {
        await client.end()
      } catch (endError) {
        console.error('Database health connection close failed', endError)
      }
    }
  }
}
