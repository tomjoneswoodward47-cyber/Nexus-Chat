import assert from 'node:assert/strict'
import test from 'node:test'
import { createEnvironmentHandler, resolveEnvironmentConfig } from '../server/admin/environment.js'

const actorId = 'c0d8fefe-3f51-4c62-9c03-9c5e0bbfc9f9'

function makeAdminClient() {
  return {
    auth: {
      async getUser(token) {
        return { data: { user: token === 'admin-token' ? { id: actorId } : null }, error: null }
      },
      async getClaims() {
        return { data: { claims: { sub: actorId, aal: 'aal2' } }, error: null }
      },
    },
    async rpc() {
      return { data: true, error: null }
    },
  }
}

function makeResponse() {
  return {
    headers: {},
    statusCode: 200,
    setHeader(name, value) {
      this.headers[name] = value
      return this
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => body ? JSON.stringify(body) : '' }
}

async function invoke(handler, body, { authorization = 'Bearer admin-token', method = 'POST' } = {}) {
  const res = makeResponse()
  await handler({ method, headers: { authorization }, body }, res)
  return res
}

function adminDependencies({ env, fetchImpl, logger = { error() {}, info() {} } }) {
  return {
    env: { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-auth-key', ...env },
    fetchImpl,
    logger,
    createSupabaseClient: () => makeAdminClient(),
  }
}

test('environment status reports missing values without returning any configured values', async () => {
  const dbUrl = 'postgresql://db-user:very-secret@db.project.supabase.co:5432/postgres'
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname
    if (path.endsWith('/env')) {
      return jsonResponse({
        envs: [{ key: 'VITE_SUPABASE_URL', target: ['production'] }],
      })
    }
    if (path.endsWith('/actions/variables')) return jsonResponse({ variables: [{ name: 'VITE_SUPABASE_URL' }] })
    if (path.endsWith('/actions/secrets')) return jsonResponse({ secrets: [{ name: 'SUPABASE_DB_URL' }] })
    throw new Error(`Unexpected request: ${path}`)
  }
  const handler = createEnvironmentHandler(adminDependencies({
    env: {
      SUPABASE_DB_URL: dbUrl,
      VERCEL_TOKEN: 'vercel-token',
      VERCEL_PROJECT_ID: 'prj_123',
      GITHUB_ENV_SYNC_TOKEN: 'github-token',
      GITHUB_DEPLOY_REPO: 'owner/repo',
    },
    fetchImpl,
  }))

  const res = await invoke(handler, { action: 'status' })
  assert.equal(res.statusCode, 200, JSON.stringify(res.body))
  assert.equal(res.body.providers.vercel.state, 'ready')
  assert.equal(res.body.providers.github.state, 'ready')
  assert.equal(res.body.providers.supabaseEdge.state, 'managed')
  assert.equal(res.body.variables.find((item) => item.key === 'SUPABASE_DB_URL').server, 'configured')
  assert.equal(res.body.variables.find((item) => item.key === 'SUPABASE_DB_URL').vercel, 'missing')
  assert.equal(res.body.variables.find((item) => item.key === 'SUPABASE_DB_URL').github, 'configured')
  assert.equal(res.body.variables.find((item) => item.key === 'SUPABASE_DB_URL').supabaseEdge, 'managed')
  assert.equal(res.body.variables.find((item) => item.key === 'SUPABASE_POOLER_URL').supabaseEdge, 'unsupported')
  assert.equal(JSON.stringify(res.body).includes('very-secret'), false)
  assert.equal(res.headers['Cache-Control'], 'no-store')
})

test('environment status names missing provider credentials explicitly', async () => {
  const handler = createEnvironmentHandler(adminDependencies({
    env: {},
    fetchImpl: async () => { throw new Error('No provider calls expected') },
  }))
  const res = await invoke(handler, { action: 'status' })

  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body.providers.vercel.missingSettings, ['VERCEL_TOKEN', 'VERCEL_PROJECT_ID'])
  assert.deepEqual(res.body.providers.github.missingSettings, [
    'GITHUB_ENV_SYNC_TOKEN (or GITHUB_DEPLOY_TOKEN)',
    'GITHUB_DEPLOY_REPO',
  ])
  assert.equal(res.body.variables.every((item) => item.vercel === 'unavailable' && item.github === 'unavailable'), true)
})

test('sync writes production values and encrypts GitHub Actions secrets', async () => {
  const sodiumModule = await import('libsodium-wrappers')
  const sodium = sodiumModule.default || sodiumModule
  await sodium.ready
  const pair = sodium.crypto_box_keypair()
  const encodedPublicKey = sodium.to_base64(pair.publicKey, sodium.base64_variants.ORIGINAL)
  const dbUrl = 'postgresql://db-user:secret-password@db.project.supabase.co:5432/postgres'
  const calls = []

  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url)
    calls.push({ url: parsed, options })
    if (parsed.hostname === 'api.vercel.com' && parsed.pathname.endsWith('/env') && options.method !== 'POST') {
      return jsonResponse({ envs: [] })
    }
    if (parsed.hostname === 'api.vercel.com' && options.method === 'POST') return jsonResponse({ id: 'created' })
    if (parsed.hostname === 'api.github.com' && parsed.pathname.endsWith('/actions/variables')) {
      if (options.method === 'POST') return jsonResponse({}, 201)
      return jsonResponse({ variables: [] })
    }
    if (parsed.hostname === 'api.github.com' && parsed.pathname.endsWith('/actions/secrets/public-key')) {
      return jsonResponse({ key: encodedPublicKey, key_id: 'github-key-id' })
    }
    if (parsed.hostname === 'api.github.com' && parsed.pathname.endsWith('/actions/secrets/SUPABASE_DB_URL')) {
      return jsonResponse({}, 201)
    }
    throw new Error(`Unexpected request: ${parsed.href}`)
  }
  const handler = createEnvironmentHandler(adminDependencies({
    env: {
      VERCEL_TOKEN: 'vercel-token',
      VERCEL_PROJECT_ID: 'prj_123',
      GITHUB_ENV_SYNC_TOKEN: 'github-token',
      GITHUB_DEPLOY_REPO: 'owner/repo',
    },
    fetchImpl,
  }))
  const res = await invoke(handler, {
    action: 'sync',
    targets: ['vercel', 'github'],
    values: {
      SUPABASE_DB_URL: dbUrl,
      VITE_SUPABASE_URL: 'https://project.supabase.co',
    },
  })

  assert.equal(res.statusCode, 200, JSON.stringify(res.body))
  assert.equal(res.body.ok, true)
  assert.equal(JSON.stringify(res.body).includes(dbUrl), false)
  const vercelDb = calls.find(({ url, options }) => url.hostname === 'api.vercel.com' && options.method === 'POST' && JSON.parse(options.body).key === 'SUPABASE_DB_URL')
  assert.equal(JSON.parse(vercelDb.options.body).type, 'encrypted')
  const vercelPublic = calls.find(({ url, options }) => url.hostname === 'api.vercel.com' && options.method === 'POST' && JSON.parse(options.body).key === 'VITE_SUPABASE_URL')
  assert.equal(JSON.parse(vercelPublic.options.body).type, 'plain')

  const githubSecret = calls.find(({ url }) => url.hostname === 'api.github.com' && url.pathname.endsWith('/actions/secrets/SUPABASE_DB_URL'))
  const encryptedValue = JSON.parse(githubSecret.options.body).encrypted_value
  assert.notEqual(encryptedValue, dbUrl)
  const decrypted = sodium.crypto_box_seal_open(
    sodium.from_base64(encryptedValue, sodium.base64_variants.ORIGINAL),
    pair.publicKey,
    pair.privateKey,
  )
  assert.equal(new TextDecoder().decode(decrypted), dbUrl)

  const githubVariable = calls.find(({ url, options }) => url.hostname === 'api.github.com' && options.method === 'POST' && url.pathname.endsWith('/actions/variables'))
  assert.equal(JSON.parse(githubVariable.options.body).value, 'https://project.supabase.co')
  assert.equal(calls.some(({ url }) => url.hostname === 'api.supabase.com'), false)
})

test('partial provider sync reports unconfigured targets and never echoes submitted values', async () => {
  const dbUrl = 'postgresql://db-user:secret-password@db.project.supabase.co:5432/postgres'
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url)
    if (parsed.hostname === 'api.vercel.com' && options.method !== 'POST') return jsonResponse({ envs: [] })
    if (parsed.hostname === 'api.vercel.com' && options.method === 'POST') return jsonResponse({ id: 'created' })
    throw new Error(`Unexpected request: ${parsed.href}`)
  }
  const handler = createEnvironmentHandler(adminDependencies({
    env: { VERCEL_TOKEN: 'vercel-token', VERCEL_PROJECT_ID: 'prj_123' },
    fetchImpl,
  }))
  const res = await invoke(handler, {
    action: 'sync',
    targets: ['vercel', 'github'],
    values: { SUPABASE_DB_URL: dbUrl },
  })

  assert.equal(res.statusCode, 502)
  assert.match(res.body.error, /github: Missing server settings/)
  assert.equal(res.body.results.find((item) => item.target === 'vercel').ok, true)
  assert.equal(JSON.stringify(res.body).includes('secret-password'), false)
})

test('sync rejects non-database keys and requests without MFA', async () => {
  const handler = createEnvironmentHandler(adminDependencies({
    env: {},
    fetchImpl: async () => { throw new Error('No provider calls expected') },
  }))
  const invalid = await invoke(handler, {
    action: 'sync',
    targets: ['vercel'],
    values: { ADMIN_SESSION_SECRET: 'do-not-accept' },
  })
  assert.equal(invalid.statusCode, 400)
  assert.match(invalid.body.error, /Unsupported database variable/)

  const noAuth = await invoke(handler, { action: 'status' }, { authorization: '' })
  assert.equal(noAuth.statusCode, 401)
})

test('provider configuration resolution supports a dedicated GitHub sync token', () => {
  assert.deepEqual(resolveEnvironmentConfig({
    VERCEL_TOKEN: 'v',
    VERCEL_PROJECT_ID: 'p',
    GITHUB_ENV_SYNC_TOKEN: 'g-env',
    GITHUB_DEPLOY_TOKEN: 'g-deploy',
    GITHUB_DEPLOY_REPO: 'owner/repo',
  }), {
    vercel: { token: 'v', projectId: 'p', teamId: '' },
    github: { token: 'g-env', repo: 'owner/repo' },
  })
})
