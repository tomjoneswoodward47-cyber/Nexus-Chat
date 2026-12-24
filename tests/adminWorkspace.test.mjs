import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { SchemaRunnerError, assertRunnable, normalizeResults, runSchemaScript } from '../server/schemaRunner.js'
import { ENSURE_MAX_SCRIPT_LENGTH, SCHEMA_SOURCE, ensureSchema, ensureStorage, readSchemaSql, schemaSqlCandidates } from '../server/admin/provision.js'
import { getDatabaseHealth } from '../server/dbHealth.js'
import { createVercelDeployment, fetchVercelDeployment, resolveVercelConfig, summarizeDeployment } from '../server/admin/deploy.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const actorId = '3f1a0c62-2b1e-4a8f-9d1c-5e7b0a4c8d21'

// ---- Navigation isolation (requirement 2) ---------------------------------

test('member navigation never links into the admin workspace', () => {
  for (const rel of [
    'src/components/DownloadBottomNav.jsx',
    'src/components/chat/appBottomNavState.jsx',
    'src/layouts/ChatLayout.jsx',
  ]) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8')
    assert.doesNotMatch(text, /['"]\/admin['"]/, `${rel} must not reference a /admin path`)
    assert.doesNotMatch(text, /path:\s*['"]\/admin/, `${rel} must not declare an admin tab`)
  }
})

test('the admin navigation owns its own complete route list', () => {
  const nav = fs.readFileSync(path.join(root, 'src/components/admin/AdminNav.jsx'), 'utf8')
  for (const route of [
    '/admin/dashboard',
    '/admin/schemas',
    '/admin/deployment',
    '/admin/maintenance',
    '/admin/users',
    '/admin/members',
    '/admin/feed',
    '/admin/notifications',
    '/admin/verification',
    '/admin/diagnostics',
  ]) {
    assert.ok(nav.includes(`path: '${route}'`), `AdminNav is missing ${route}`)
  }
})

// ---- Conversations per member (requirement 2) ------------------------------

test('the dashboard no longer renders or fetches the Recent activity feed', () => {
  const dashboard = fs.readFileSync(path.join(root, 'src/pages/AdminDashboard.jsx'), 'utf8')
  assert.doesNotMatch(dashboard, /Recent activity/, 'the Recent activity card must be gone')
  assert.doesNotMatch(dashboard, /from\('messages'\)/, 'the dashboard must not query messages')

  const gateway = fs.readFileSync(path.join(root, 'server/appwriteGateway.js'), 'utf8')
  const dashboardCase = gateway.slice(
    gateway.indexOf("case 'admin.dashboard'"),
    gateway.indexOf("case 'admin.members.list'"),
  )
  assert.ok(dashboardCase.length > 0, 'the admin.dashboard case must still exist')
  assert.match(dashboardCase, /public\.members/, 'admin.dashboard still serves the newest members')
  assert.doesNotMatch(dashboardCase, /public\.messages/, 'admin.dashboard must not read messages')
})

test('the per-member conversation view is reachable from the user list and admin-only', () => {
  const page = fs.readFileSync(path.join(root, 'src/pages/AdminUserConversations.jsx'), 'utf8')
  for (const text of ['admin_member_conversations', 'admin_chat_messages', 'recipient_ids', 'Show conversation']) {
    assert.match(page, new RegExp(text), `the conversation view must include ${text}`)
  }

  // The entry point lives in the user management list.
  const manager = fs.readFileSync(path.join(root, 'src/components/AdminMemberManager.jsx'), 'utf8')
  assert.match(manager, /\/admin\/users\/\$\{m\.id\}\/conversations/, 'a member row must link to its conversations')

  // A stale PostgREST schema cache answers the admin RPCs with PGRST202. The
  // view must recognise that code (and the "schema cache" wording) and explain
  // how to fix it instead of surfacing the raw RPC error.
  assert.match(page, /function isSchemaCacheError\(error\)/)
  assert.match(page, /'PGRST202'/)
  assert.match(page, /schema cache/i)
  assert.match(page, /adminLoadErrorMessage\(listError, 'The conversations list'\)/)
  assert.match(page, /adminLoadErrorMessage\(historyError, 'This conversation’s history'\)/)
  assert.match(page, /supabase\.rpc\('admin_member_conversations', \{ _user_id: userId \}\)/)
  assert.match(page, /@type \{AdminMemberConversation\[\]\}/)

  // The route is mounted inside the guarded admin subtree, so AdminGuard owns
  // the access control for the page itself.
  const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8')
  assert.match(app, /path="users\/:userId\/conversations"/)
})

test('the dedicated admin layout is not the member shell', () => {
  const layout = fs.readFileSync(path.join(root, 'src/layouts/AdminLayout.jsx'), 'utf8')
  assert.match(layout, /<Outlet \/>/)
  // The layout may *mention* the member chrome in a comment, so only real
  // imports/render usage count as a violation.
  assert.doesNotMatch(layout, /import\s+[^'\n]*(BottomNav|AppTopNav)/)
  assert.doesNotMatch(layout, /<(BottomNav|AppTopNav)\b/)
})

// ---- Admin API router (requirement 3) -------------------------------------

test('the consolidated admin router registers every admin endpoint', () => {
  const router = fs.readFileSync(path.join(root, 'api/admin/[...path].js'), 'utf8')
  for (const key of ['session', 'diagnostics', 'maintenance', 'deploy', 'schema', 'environment']) {
    assert.ok(new RegExp(`\\b${key}:\\s*\\w+Handler`).test(router), `the ${key} route is missing`)
  }
})

// ---- Schema runner (requirement 3, DB Schemas page) -----------------------

// A fake pg client that answers the runner's transactional preamble and returns
// one result object per semicolon-terminated statement, like node-postgres does
// for a multi-statement simple query.
function makeSchemaClient({ failOn } = {}) {
  const calls = []
  return {
    calls,
    async connect() {},
    async end() {},
    async query(sql, values = []) {
      const text = String(sql)
      calls.push({ sql: text, values })
      const lower = text.toLowerCase().trim()
      if (lower === 'begin' || lower === 'commit' || lower === 'rollback') return { command: lower.toUpperCase(), rows: [] }
      if (lower.includes('pg_advisory_xact_lock') || lower.startsWith('set local')) return { rows: [] }
      if (lower.includes('insert into public.admin_audit_log')) return { command: 'INSERT', rows: [] }
      if (failOn && failOn.test(text)) throw new Error('syntax error at or near "bogus"')
      return text
        .split(';')
        .map((statement) => statement.trim())
        .filter(Boolean)
        .map((statement) => (/^select/i.test(statement)
          ? { command: 'SELECT', rowCount: 1, rows: [{ ok: true }] }
          : { command: 'CREATE', rowCount: null, rows: [] }))
    },
  }
}

test('returns one normalised result per statement', () => {
  const results = normalizeResults([
    { command: 'CREATE', rowCount: null, rows: [] },
    { command: 'SELECT', rowCount: 2, rows: [{ a: 1 }, { a: 2 }] },
  ])
  assert.deepEqual(results.map((r) => r.command), ['CREATE', 'SELECT'])
  assert.equal(results[1].rowCount, 2)
  assert.equal(normalizeResults({ command: 'SELECT', rows: [] }).length, 1)
})

test('an empty or oversized script is rejected before any connection', () => {
  assert.throws(() => assertRunnable('   '), (error) => error instanceof SchemaRunnerError && error.status === 400)
  assert.throws(() => assertRunnable('x'.repeat(100_001)), (error) => error instanceof SchemaRunnerError && error.status === 413)
})

test('runSchemaScript runs the whole script in one transaction and audits it', async () => {
  const client = makeSchemaClient()
  const report = await runSchemaScript({ actorId, script: 'create index on public.messages (chat_id); select count(*) from public.messages;', client })

  assert.equal(report.committed, true)
  assert.equal(report.statementCount, 2)
  assert.deepEqual(report.results.map((r) => r.command), ['CREATE', 'SELECT'])
  assert.deepEqual(report.rows, [{ ok: true }])
  assert.equal(report.auditLogged, true)
  assert.equal(typeof report.durationMs, 'number')

  const order = client.calls.map((call) => call.sql.toLowerCase().trim())
  assert.equal(order[0], 'begin')
  const commitAt = order.indexOf('commit')
  const auditAt = order.findIndex((sql) => sql.startsWith('insert into public.admin_audit_log'))
  assert.ok(order.includes('commit'), 'the script must commit')
  assert.ok(auditAt > commitAt, 'the audit row is written after the transaction')
})

test('runSchemaScript rolls back and still audits when the script fails', async () => {
  const client = makeSchemaClient({ failOn: /bogus/ })
  await assert.rejects(
    () => runSchemaScript({ actorId, script: 'create table bogus ();', client }),
    (error) => error instanceof SchemaRunnerError && error.report?.committed === false,
  )
  const order = client.calls.map((call) => call.sql.toLowerCase().trim())
  assert.ok(order.includes('rollback'), 'a failed script must roll back')
  assert.equal(order.includes('commit'), false, 'a failed script must never commit')
  assert.ok(order.some((sql) => sql.startsWith('insert into public.admin_audit_log')), 'even a failed run is audited')
})

// ---- Ensure schema action (requirement: provision any missing objects) -----

test('readSchemaSql reads the bundled canonical schema from the workspace', () => {
  const { sql, path: resolved } = readSchemaSql()
  assert.ok(sql.length > 1000, 'the canonical schema is a large idempotent file')
  assert.match(sql, /create table if not exists public\.members/i)
  assert.ok(resolved.replace(/\\/g, '/').endsWith(SCHEMA_SOURCE), 'the resolved path points at the bundled file')
})

test('readSchemaSql fails with a 503 when the bundled file is absent', () => {
  assert.throws(
    () => readSchemaSql(['/nonexistent/one.sql', '/nonexistent/two.sql']),
    (error) => error instanceof SchemaRunnerError && error.status === 503,
  )
})

test('schemaSqlCandidates covers cwd, parent and module-relative locations', () => {
  const candidates = schemaSqlCandidates(path.join('base', 'root'))
  assert.equal(candidates.length, 3)
  for (const candidate of candidates) {
    assert.ok(candidate.replace(/\\/g, '/').endsWith(SCHEMA_SOURCE), `${candidate} must resolve to the schema file`)
  }
})

test('ensureStorage skips when unconfigured and never throws on a bucket error', async () => {
  const skipped = await ensureStorage({ configured: false })
  assert.equal(skipped.status, 'skipped')

  const errored = await ensureStorage({ configured: true, ensureBucket: async () => { throw new Error('boom') } })
  assert.equal(errored.status, 'error')
  assert.equal(errored.detail, 'boom')

  const created = await ensureStorage({ configured: true, ensureBucket: async () => ({ provider: 'cloudflare-r2', status: 'created', bucket: 'b' }) })
  assert.equal(created.status, 'created')
})

test('ensureSchema applies the canonical schema, verifies objects and provisions storage', async () => {
  const runCalls = []
  const result = await ensureSchema({
    databaseUrl: 'postgres://example/db',
    actorId,
    readSql: () => ({ sql: 'select 1;', path: '/tmp/schema.sql' }),
    run: async (options) => {
      runCalls.push(options)
      return { committed: true, statementCount: 2, results: [{ command: 'CREATE' }, { command: 'SELECT' }], durationMs: 12, auditLogged: true }
    },
    verify: async () => ({ ok: true, checks: [{ name: 'table public.members', pass: true }] }),
    storage: async () => ({ provider: 'cloudflare-r2', status: 'exists', bucket: 'nexus' }),
  })

  assert.equal(result.ok, true)
  assert.equal(result.providers.supabase.source, SCHEMA_SOURCE)
  assert.equal(result.providers.supabase.statements, 2)
  assert.deepEqual(result.providers.supabase.statementsByCommand, { CREATE: 1, SELECT: 1 })
  assert.equal(result.providers.supabase.auditLogged, true)
  assert.equal(result.providers.supabase.verification.ok, true)
  assert.equal(result.providers.storage.status, 'exists')
  assert.equal(result.providers.appwrite.status, 'n/a')

  // The ensure path raises the size cap past the hand-authored limit and tags
  // its audit row distinctly.
  assert.equal(runCalls[0].maxLength, ENSURE_MAX_SCRIPT_LENGTH)
  assert.equal(runCalls[0].auditPrefix, 'schema_ensure')
})

test('ensureSchema reports ok:false when verification fails', async () => {
  const result = await ensureSchema({
    databaseUrl: 'postgres://example/db',
    actorId,
    readSql: () => ({ sql: 'select 1;' }),
    run: async () => ({ committed: true, statementCount: 1, results: [], durationMs: 1, auditLogged: true }),
    verify: async () => ({ ok: false, checks: [{ name: 'table public.members', pass: false }] }),
    storage: async () => ({ provider: 'cloudflare-r2', status: 'skipped', detail: 'not configured' }),
  })
  assert.equal(result.ok, false)
  assert.equal(result.providers.supabase.verification.ok, false)
})

test('the schema endpoint exposes the ensure action and bundles the schema file', () => {
  const source = fs.readFileSync(path.join(root, 'server/admin/schema.js'), 'utf8')
  assert.match(source, /body\.action === 'ensure'/)
  assert.match(source, /ensureSchema/)
  assert.match(source, /ensured/)

  const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'))
  assert.equal(vercel.functions['api/admin/[...path].js'].includeFiles, 'docs/supabase-schema.sql')
})

// ---- Database health (requirement 3, DB Maintenance page) -----------------

test('getDatabaseHealth gathers size, connections, version and table rows', async () => {
  const client = {
    async connect() {},
    async end() {},
    async query(sql) {
      const lower = String(sql).toLowerCase()
      if (lower.includes('pg_database_size')) return { rows: [{ bytes: '1048576' }] }
      if (lower.includes('pg_stat_activity')) return { rows: [{ count: 7 }] }
      if (lower.includes('server_version')) return { rows: [{ version: '15.4' }] }
      if (lower.includes('pg_stat_user_tables')) return { rows: [{ name: 'messages', rows: '42' }] }
      throw new Error(`unexpected query: ${sql}`)
    },
  }
  const health = await getDatabaseHealth({ client })
  assert.equal(health.databaseSizeBytes, 1048576)
  assert.equal(health.connectionCount, 7)
  assert.equal(health.serverVersion, 'PostgreSQL 15.4')
  assert.deepEqual(health.tables, [{ name: 'messages', rows: 42 }])
})

// ---- Deployment helpers (requirement 3, Production Deployment page) -------

test('resolveVercelConfig reads token, project and team from the environment', () => {
  const config = resolveVercelConfig({ VERCEL_TOKEN: ' tok ', VERCEL_PROJECT_ID: 'prj_1', VERCEL_ORG_ID: 'team_1' })
  assert.deepEqual(config, { token: 'tok', projectId: 'prj_1', teamId: 'team_1' })
  assert.deepEqual(resolveVercelConfig({}), { token: '', projectId: '', teamId: '' })
})

test('summarizeDeployment normalises a Vercel deployment for the page', () => {
  const summary = summarizeDeployment({
    uid: 'dpl_1',
    state: 'ready',
    url: 'app.vercel.app',
    meta: { githubCommitSha: 'abc123', githubCommitMessage: 'ship it' },
    createdAt: 1_700_000_000_000,
  })
  assert.equal(summary.id, 'dpl_1')
  assert.equal(summary.state, 'READY')
  assert.equal(summary.url, 'https://app.vercel.app')
  assert.equal(summary.commitSha, 'abc123')
  assert.equal(summary.commitMessage, 'ship it')
})

test('the deploy button starts a Vercel deployment instead of dispatching a workflow', async () => {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    if (String(url).includes('/v9/projects/')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ name: 'nexus-chat-world', link: { type: 'github', repoId: 42, org: 'acme', repo: 'nexus' } }) }
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'dpl_new', readyState: 'QUEUED', url: 'nexus.vercel.app' }) }
  }

  const deployment = await createVercelDeployment({ token: 'tok', projectId: 'prj_1', teamId: '' }, { ref: 'main', fetchImpl })
  assert.equal(deployment.id, 'dpl_new')

  const create = calls.find((call) => call.url.includes('/v13/deployments'))
  assert.ok(create, 'the project is deployed through the Vercel deployments endpoint')
  assert.equal(create.options.method, 'POST')
  assert.equal(new URL(create.url).searchParams.get('forceNew'), '1')
  const payload = JSON.parse(create.options.body)
  assert.equal(payload.target, 'production')
  assert.deepEqual(payload.gitSource, { type: 'github', ref: 'main', repoId: 42, org: 'acme', repo: 'nexus' })
})

test('a deployment state is polled by id through the Vercel API', async () => {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    return { ok: true, status: 200, text: async () => JSON.stringify({ uid: 'dpl_1', readyState: 'BUILDING' }) }
  }
  const deployment = await fetchVercelDeployment({ token: 'tok', projectId: 'prj_1', teamId: '' }, 'dpl_1', { fetchImpl })
  assert.equal(deployment.readyState, 'BUILDING')
  assert.equal(new URL(calls[0].url).pathname, '/v13/deployments/dpl_1')
})

test('the deploy handler no longer polls GitHub workflow runs', () => {
  const source = fs.readFileSync(path.join(root, 'server/admin/deploy.js'), 'utf8')
  assert.match(source, /\/v13\/deployments/)
  assert.doesNotMatch(source, /fetchLatestRun|summarizeRun|fetchRunSteps/)
})
