import { createClient } from '@supabase/supabase-js'

const DATABASE_VARIABLES = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_DB_URL',
  'SUPABASE_POOLER_URL',
]
const VARIABLE_LABELS = {
  VITE_SUPABASE_URL: 'Browser project URL',
  VITE_SUPABASE_ANON_KEY: 'Browser publishable / anon key',
  SUPABASE_URL: 'Server project URL',
  SUPABASE_ANON_KEY: 'Server publishable / anon key',
  SUPABASE_SERVICE_ROLE_KEY: 'Server service-role key',
  SUPABASE_DB_URL: 'Direct database connection',
  SUPABASE_POOLER_URL: 'Pooled database connection',
}
const GITHUB_VARIABLES = new Set([
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
])
const EDGE_MANAGED_VARIABLES = new Set([
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_DB_URL',
])
const MAX_VALUE_LENGTH = 32_768
const VERCEL_API = 'https://api.vercel.com'
const GITHUB_API = 'https://api.github.com'
const VERCEL_PLAIN_VARIABLES = new Set([
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
])

class ProviderRequestError extends Error {
  constructor(provider, status, invalidResponse = false) {
    super(`${provider} request failed.`)
    this.provider = provider
    this.status = status
    this.invalidResponse = invalidResponse
  }
}

export function resolveEnvironmentConfig(env = process.env) {
  return {
    vercel: {
      token: String(env.VERCEL_TOKEN || '').trim(),
      projectId: String(env.VERCEL_PROJECT_ID || '').trim(),
      teamId: String(env.VERCEL_ORG_ID || env.VERCEL_TEAM_ID || '').trim(),
    },
    github: {
      token: String(env.GITHUB_ENV_SYNC_TOKEN || env.GITHUB_DEPLOY_TOKEN || '').trim(),
      repo: String(env.GITHUB_DEPLOY_REPO || '').trim(),
    },
  }
}

function isConfigured(value) {
  const normalized = String(value || '').trim().toLowerCase()
  return Boolean(normalized) && ![
    'your_',
    'your-project',
    'your-real-project-id',
    'example.com',
    'replace-me',
    'changeme',
  ].some((placeholder) => normalized.includes(placeholder))
}

function providerErrorMessage(error, provider) {
  if (error?.invalidResponse) {
    return `${provider} returned an invalid response; verify provider status before retrying.`
  }
  const status = Number(error?.status) || 0
  if (status === 401 || status === 403) {
    return provider === 'vercel'
      ? 'Vercel rejected the token or it lacks project environment-variable write access.'
      : 'GitHub rejected the token or it lacks Actions secrets and variables write access.'
  }
  if (status === 404) return `The configured ${provider === 'vercel' ? 'Vercel project' : 'GitHub repository'} was not found.`
  if (status === 429) return `${provider} rate limit reached. Try again shortly.`
  if (!status) return `${provider} could not be reached. Try again shortly.`
  return `${provider} returned HTTP ${status}.`
}

async function requestJson(fetchImpl, provider, url, options = {}) {
  let response
  try {
    response = await fetchImpl(url, options)
  } catch {
    throw new ProviderRequestError(provider, 0)
  }

  const text = await response.text()
  if (!response.ok) throw new ProviderRequestError(provider, response.status)

  let payload = {}
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      throw new ProviderRequestError(provider, response.status, true)
    }
  } else if ((options.method || 'GET') === 'GET') {
    throw new ProviderRequestError(provider, response.status, true)
  }
  return payload
}

function vercelUrl(config, pathname) {
  const url = new URL(pathname, VERCEL_API)
  if (config.teamId) url.searchParams.set('teamId', config.teamId)
  return url
}

function vercelHeaders(config) {
  return {
    Authorization: `Bearer ${config.token}`,
    'Content-Type': 'application/json',
  }
}

function vercelType(key) {
  return VERCEL_PLAIN_VARIABLES.has(key) ? 'plain' : 'encrypted'
}

function githubRepoPath(config) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(config.repo)) return ''
  return `/repos/${config.repo}`
}

function githubHeaders(config) {
  return {
    Authorization: `Bearer ${config.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  }
}

function githubUrl(config, pathname) {
  return new URL(`${githubRepoPath(config)}${pathname}`, GITHUB_API)
}

async function githubRequest(config, pathname, { fetchImpl, method = 'GET', body } = {}) {
  return requestJson(fetchImpl, 'GitHub', githubUrl(config, pathname), {
    method,
    headers: githubHeaders(config),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function productionMatches(envs, key) {
  return envs.filter((entry) =>
    entry.key === key &&
    Array.isArray(entry.target) &&
    entry.target.includes('production') &&
    !entry.gitBranch
  )
}

function vercelStatusForKey(envs, key) {
  const matches = productionMatches(envs, key)
  if (matches.length > 1) return 'conflict'
  if (!matches.length) return 'missing'
  if (matches[0].target.length !== 1 || matches[0].target[0] !== 'production') return 'shared'
  return 'configured'
}

function missingVercelSettings(config) {
  return [
    !config.token && 'VERCEL_TOKEN',
    !config.projectId && 'VERCEL_PROJECT_ID',
  ].filter(Boolean)
}

function missingGithubSettings(config) {
  return [
    !config.token && 'GITHUB_ENV_SYNC_TOKEN (or GITHUB_DEPLOY_TOKEN)',
    !config.repo && 'GITHUB_DEPLOY_REPO',
    config.repo && !githubRepoPath(config) && 'GITHUB_DEPLOY_REPO must be owner/repository',
  ].filter(Boolean)
}

async function fetchVercelEnvs(config, fetchImpl) {
  const payload = await requestJson(
    fetchImpl,
    'Vercel',
    vercelUrl(config, `/v9/projects/${encodeURIComponent(config.projectId)}/env?limit=100`),
    { headers: vercelHeaders(config) },
  )
  if (!Array.isArray(payload.envs)) throw new ProviderRequestError('Vercel', 200, true)
  return payload.envs
}

async function fetchGithubNames(config, fetchImpl) {
  const [variables, secrets] = await Promise.all([
    githubRequest(config, '/actions/variables?per_page=100', { fetchImpl }),
    githubRequest(config, '/actions/secrets?per_page=100', { fetchImpl }),
  ])
  if (!Array.isArray(variables.variables) || !Array.isArray(secrets.secrets)) {
    throw new ProviderRequestError('GitHub', 200, true)
  }
  return {
    variables: new Set(variables.variables.map((item) => item.name)),
    secrets: new Set(secrets.secrets.map((item) => item.name)),
  }
}

function githubStatusForKey(names, key) {
  return (GITHUB_VARIABLES.has(key) ? names.variables : names.secrets).has(key) ? 'configured' : 'missing'
}

function edgeStatusForKey(key) {
  if (EDGE_MANAGED_VARIABLES.has(key)) return 'managed'
  if (key === 'SUPABASE_POOLER_URL') return 'unsupported'
  return 'not-applicable'
}

export async function getEnvironmentStatus({ env = process.env, fetchImpl = fetch } = {}) {
  const config = resolveEnvironmentConfig(env)
  let vercelNames = null
  let githubNames = null
  const providers = {
    vercel: { label: 'Vercel Production', state: 'unconfigured', missingSettings: missingVercelSettings(config.vercel) },
    github: { label: 'GitHub Actions', state: 'unconfigured', missingSettings: missingGithubSettings(config.github) },
    supabaseEdge: {
      label: 'Supabase Edge Functions',
      state: 'managed',
      message: 'Supabase injects the project URL, API keys, and database URL. Custom SUPABASE_* names are reserved.',
    },
  }

  if (!providers.vercel.missingSettings.length) {
    try {
      vercelNames = await fetchVercelEnvs(config.vercel, fetchImpl)
      providers.vercel.state = 'ready'
      providers.vercel.missingSettings = []
    } catch (error) {
      providers.vercel.state = 'error'
      providers.vercel.error = providerErrorMessage(error, 'vercel')
    }
  }

  if (!providers.github.missingSettings.length) {
    try {
      githubNames = await fetchGithubNames(config.github, fetchImpl)
      providers.github.state = 'ready'
      providers.github.missingSettings = []
    } catch (error) {
      providers.github.state = 'error'
      providers.github.error = providerErrorMessage(error, 'github')
    }
  }

  return {
    ok: true,
    providers,
    variables: DATABASE_VARIABLES.map((key) => ({
      key,
      label: VARIABLE_LABELS[key],
      server: isConfigured(env[key]) ? 'configured' : 'missing',
      vercel: vercelNames ? vercelStatusForKey(vercelNames, key) : 'unavailable',
      github: githubNames ? githubStatusForKey(githubNames, key) : 'unavailable',
      supabaseEdge: edgeStatusForKey(key),
    })),
  }
}

function normalizeValues(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Provide database variable values to sync.')
  }
  const unknown = Object.keys(input).filter((key) => !DATABASE_VARIABLES.includes(key))
  if (unknown.length) throw new Error(`Unsupported database variable: ${unknown.join(', ')}.`)

  const values = {}
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== 'string') throw new Error(`${key} must be a text value.`)
    if (value.length > MAX_VALUE_LENGTH) throw new Error(`${key} exceeds the maximum allowed length.`)
    if (value.trim()) values[key] = value
  }
  if (!Object.keys(values).length) throw new Error('Enter at least one non-empty value; blank fields are left unchanged.')
  return values
}

function runtimeValues(env) {
  const values = {}
  const missing = []
  for (const key of DATABASE_VARIABLES) {
    if (isConfigured(env[key])) values[key] = String(env[key])
    else missing.push(key)
  }
  return { values, missing }
}

async function syncVercel(values, config, fetchImpl) {
  const missing = missingVercelSettings(config)
  if (missing.length) {
    return { target: 'vercel', ok: false, updated: [], error: `Missing server settings: ${missing.join(', ')}.` }
  }

  const updated = []
  const failed = []
  let envs
  try {
    envs = await fetchVercelEnvs(config, fetchImpl)
  } catch (error) {
    return { target: 'vercel', ok: false, updated, error: providerErrorMessage(error, 'vercel') }
  }

  for (const [key, value] of Object.entries(values)) {
    const matches = productionMatches(envs, key)
    if (matches.length > 1) {
      failed.push({ key, error: 'Multiple Production entries exist; resolve the duplicates in Vercel first.' })
      continue
    }
    const existing = matches[0]
    if (existing && (existing.target.length !== 1 || existing.target[0] !== 'production')) {
      failed.push({ key, error: 'This variable is shared with another Vercel target; make it Production-only first.' })
      continue
    }

    const projectPath = `/v9/projects/${encodeURIComponent(config.projectId)}/env`
    try {
      if (existing) {
        await requestJson(fetchImpl, 'Vercel', vercelUrl(config, `${projectPath}/${encodeURIComponent(existing.id)}`), {
          method: 'PATCH',
          headers: vercelHeaders(config),
          body: JSON.stringify({ value, target: ['production'] }),
        })
      } else {
        await requestJson(fetchImpl, 'Vercel', vercelUrl(config, `/v10/projects/${encodeURIComponent(config.projectId)}/env`), {
          method: 'POST',
          headers: vercelHeaders(config),
          body: JSON.stringify({ key, value, type: vercelType(key), target: ['production'] }),
        })
      }
      updated.push(key)
    } catch (error) {
      failed.push({ key, error: providerErrorMessage(error, 'vercel') })
    }
  }

  return { target: 'vercel', ok: failed.length === 0, updated, failed }
}

async function getSodium() {
  const imported = await import('libsodium-wrappers')
  const sodium = imported.default || imported
  await sodium.ready
  return sodium
}

async function encryptGithubSecret(value, publicKey) {
  const sodium = await getSodium()
  const key = sodium.from_base64(publicKey, sodium.base64_variants.ORIGINAL)
  const encrypted = sodium.crypto_box_seal(new TextEncoder().encode(value), key)
  return sodium.to_base64(encrypted, sodium.base64_variants.ORIGINAL)
}

async function syncGithub(values, config, fetchImpl) {
  const missing = missingGithubSettings(config)
  if (missing.length) {
    return { target: 'github', ok: false, updated: [], error: `Missing server settings: ${missing.join(', ')}.` }
  }

  const updated = []
  const failed = []
  const publicKeys = Object.keys(values).filter((key) => GITHUB_VARIABLES.has(key))
  const secretKeys = Object.keys(values).filter((key) => !GITHUB_VARIABLES.has(key))
  let existingVariables = new Set()
  let publicKey = null

  try {
    if (publicKeys.length) {
      const payload = await githubRequest(config, '/actions/variables?per_page=100', { fetchImpl })
      if (!Array.isArray(payload.variables)) throw new ProviderRequestError('GitHub', 200, true)
      existingVariables = new Set(payload.variables.map((item) => item.name))
    }
    if (secretKeys.length) {
      publicKey = await githubRequest(config, '/actions/secrets/public-key', { fetchImpl })
      if (!publicKey?.key || !publicKey?.key_id) throw new ProviderRequestError('GitHub', 0)
    }
  } catch (error) {
    return { target: 'github', ok: false, updated, error: providerErrorMessage(error, 'github') }
  }

  for (const key of publicKeys) {
    const exists = existingVariables.has(key)
    const pathname = exists ? `/actions/variables/${encodeURIComponent(key)}` : '/actions/variables'
    try {
      await githubRequest(config, pathname, {
        fetchImpl,
        method: exists ? 'PATCH' : 'POST',
        body: { name: key, value: values[key] },
      })
      updated.push(key)
    } catch (error) {
      failed.push({ key, error: providerErrorMessage(error, 'github') })
    }
  }

  for (const key of secretKeys) {
    try {
      const encryptedValue = await encryptGithubSecret(values[key], publicKey.key)
      await githubRequest(config, `/actions/secrets/${encodeURIComponent(key)}`, {
        fetchImpl,
        method: 'PUT',
        body: { encrypted_value: encryptedValue, key_id: publicKey.key_id },
      })
      updated.push(key)
    } catch (error) {
      failed.push({
        key,
        error: error instanceof ProviderRequestError
          ? providerErrorMessage(error, 'github')
          : 'GitHub secret encryption could not be completed.',
      })
    }
  }

  return { target: 'github', ok: failed.length === 0, updated, failed }
}

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  return res.status(status).json(body)
}

function syncSummary(results) {
  return results.map((result) => {
    if (result.ok) return `${result.target}: updated ${result.updated.join(', ') || 'no variables'}.`
    const keyErrors = (result.failed || []).map(({ key, error }) => `${key}: ${error}`)
    return `${result.target}: ${[result.error, ...keyErrors].filter(Boolean).join(' ')}`
  }).join(' ')
}

export function createEnvironmentHandler({
  createSupabaseClient = createClient,
  env = process.env,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  return async function environmentHandler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' })

    const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !serviceKey) return send(res, 503, { error: 'Server-side Supabase authentication is not configured.' })

    const token = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1]
    if (!token) return send(res, 401, { error: 'Sign in required.' })

    const admin = createSupabaseClient(url, serviceKey, { auth: { persistSession: false } })
    const { data, error } = await admin.auth.getUser(token)
    if (error || !data?.user) return send(res, 401, { error: 'Sign in required.' })

    const { data: claimsData, error: claimsError } = await admin.auth.getClaims(token)
    if (claimsError || claimsData?.claims?.sub !== data.user.id) return send(res, 401, { error: 'Sign in required.' })
    if (claimsData.claims.aal !== 'aal2') {
      return send(res, 403, { error: 'Administrator multi-factor authentication is required.' })
    }

    const { data: isAdmin, error: roleError } = await admin.rpc('has_role', { _user_id: data.user.id, _role: 'admin' })
    if (roleError) {
      logger.error('Admin role check failed', roleError)
      return send(res, 503, { error: 'Admin access could not be verified.' })
    }
    if (isAdmin !== true) return send(res, 403, { error: 'Admins only.' })

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
    const action = String(body.action || 'status')
    if (action === 'status') {
      return send(res, 200, await getEnvironmentStatus({ env, fetchImpl }))
    }

    if (action !== 'sync' && action !== 'sync-runtime') {
      return send(res, 400, { error: 'Unknown environment action.' })
    }

    const targets = Array.isArray(body.targets) ? [...new Set(body.targets)] : []
    if (!targets.length || targets.some((target) => !['vercel', 'github'].includes(target))) {
      return send(res, 400, { error: 'Choose Vercel Production and/or GitHub Actions as sync targets.' })
    }

    let values
    try {
      if (action === 'sync-runtime') {
        const runtime = runtimeValues(env)
        values = runtime.values
        if (!Object.keys(values).length) {
          return send(res, 400, { error: `No configured database variables are available on this server. Missing: ${runtime.missing.join(', ')}.` })
        }
      } else {
        values = normalizeValues(body.values)
      }
    } catch (validationError) {
      return send(res, 400, { error: validationError.message })
    }

    const config = resolveEnvironmentConfig(env)
    const results = await Promise.all(targets.map((target) =>
      target === 'vercel'
        ? syncVercel(values, config.vercel, fetchImpl)
        : syncGithub(values, config.github, fetchImpl)
    ))
    const ok = results.every((result) => result.ok)
    logger.info?.('Admin database environment sync', {
      actorId: data.user.id,
      targets,
      keys: Object.keys(values),
      ok,
    })
    if (!ok) {
      return send(res, 502, {
        ok: false,
        error: `Some provider updates failed. ${syncSummary(results)} Successful writes are not rolled back; refresh status before retrying.`,
        results,
      })
    }
    return send(res, 200, { ok: true, results, message: syncSummary(results) })
  }
}

export default createEnvironmentHandler()
