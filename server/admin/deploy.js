import { createClient } from '@supabase/supabase-js'

// Admin-only: production deployment controls for the app.
//
// Triggering a deploy creates a new production deployment of the branch through
// the Vercel API — the same outcome a push to main produces through Vercel's Git
// integration — then reports the live deployment state so the admin deploy
// button can show real-time progress and a clear success/error result. It also
// lists the deployment history and rolls production back to a previously-ready
// deployment.
//
// The GitHub helpers below are kept because database backups still dispatch a
// GitHub Actions workflow (see maintenance.js); the deploy button no longer does.
//
// Mirrors the strongest admin checks used by /api/admin/session and
// /api/admin/maintenance: a Supabase Bearer token, an aal2 (MFA) session and the
// admin role, all verified server-side with the service-role key.
//
// Reached through the consolidated /api/admin/[...path] router.

const DEFAULT_WORKFLOW = 'deploy-production.yml'
const DEFAULT_REF = 'main'
const DEFAULT_API_VERSION = '2022-11-28'

export function resolveDeployConfig(env = process.env) {
  return {
    token: String(env.GITHUB_DEPLOY_TOKEN || '').trim(),
    repo: String(env.GITHUB_DEPLOY_REPO || '').trim(),
    workflow: String(env.GITHUB_DEPLOY_WORKFLOW || DEFAULT_WORKFLOW).trim() || DEFAULT_WORKFLOW,
    ref: String(env.GITHUB_DEPLOY_REF || DEFAULT_REF).trim() || DEFAULT_REF,
  }
}

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  return res.status(status).json(body)
}

function githubEndpoint(config, pathname, query) {
  const base = config.repo ? `https://api.github.com/repos/${config.repo}` : 'https://api.github.com'
  const url = new URL(`${base}${pathname}`)
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
  }
  return url
}

// Shared GitHub REST helper. Also reused by the app-release check in
// maintenance.js, so it is exported alongside the workflow dispatcher.
export async function githubRequest(config, pathname, { method = 'GET', query, body, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(githubEndpoint(config, pathname, query), {
    method,
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': DEFAULT_API_VERSION,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let payload = {}
  try {
    payload = text ? JSON.parse(text) : {}
  } catch {
    payload = {}
  }
  if (!response.ok) {
    const error = new Error(payload?.message || `GitHub API ${method} ${pathname} failed (HTTP ${response.status}).`)
    error.status = response.status
    error.service = 'github'
    throw error
  }
  return payload
}

// POST /repos/{repo}/actions/workflows/{workflow}/dispatches — returns 204 with
// no body on success. Still used by maintenance.js to run database backups and
// the admin "Build App" button, which passes the target version as an input.
// The `inputs` key is omitted entirely when none are supplied so the request
// body stays exactly `{ ref }` for the callers that do not use inputs.
export async function dispatchWorkflow(config, { inputs, fetchImpl = fetch } = {}) {
  const body = { ref: config.ref }
  if (inputs && Object.keys(inputs).length) body.inputs = inputs
  await githubRequest(config, `/actions/workflows/${encodeURIComponent(config.workflow)}/dispatches`, {
    method: 'POST',
    body,
    fetchImpl,
  })
  return { dispatched: true, workflow: config.workflow, ref: config.ref }
}

// Maps a raw GitHub failure to an operator-legible message and HTTP status. The
// most common failure is a token that lacks Actions: write access (403).
export function describeGithubError(error) {
  const status = Number(error?.status) || 0
  if (status === 401) return { status: 503, error: 'The deployment token was rejected by GitHub. Check GITHUB_DEPLOY_TOKEN.' }
  if (status === 403) return { status: 403, error: 'The deployment token cannot dispatch workflows. Grant it Actions: write access.' }
  if (status === 404) return { status: 404, error: 'The deployment workflow was not found. Check GITHUB_DEPLOY_REPO and GITHUB_DEPLOY_WORKFLOW.' }
  return { status: 502, error: 'GitHub did not accept the deployment request. Try again shortly.' }
}

function describeVercelError(error) {
  const status = Number(error?.status) || 0
  if (status === 401 || status === 403) {
    return { status: 403, error: 'The Vercel token was rejected or lacks access. Check VERCEL_TOKEN and VERCEL_PROJECT_ID.' }
  }
  if (status === 404) return { status: 404, error: 'The Vercel project or deployment was not found.' }
  return { status: 502, error: error?.message || 'Vercel did not accept the request. Try again shortly.' }
}

// ---- Vercel API (deployment trigger + history + rollback) ------------------

const DEFAULT_VERCEL_API = 'https://api.vercel.com'

export function resolveVercelConfig(env = process.env) {
  return {
    token: String(env.VERCEL_TOKEN || '').trim(),
    projectId: String(env.VERCEL_PROJECT_ID || '').trim(),
    teamId: String(env.VERCEL_ORG_ID || env.VERCEL_TEAM_ID || '').trim(),
  }
}

function vercelEndpoint(config, pathname, query) {
  const url = new URL(pathname, DEFAULT_VERCEL_API)
  if (config.teamId) url.searchParams.set('teamId', config.teamId)
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
  }
  return url
}

async function vercelRequest(config, pathname, { method = 'GET', query, body, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(vercelEndpoint(config, pathname, query), {
    method,
    headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let payload = {}
  try {
    payload = text ? JSON.parse(text) : {}
  } catch {
    payload = {}
  }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || `Vercel API ${method} ${pathname} failed (HTTP ${response.status}).`)
    error.status = response.status
    error.service = 'vercel'
    throw error
  }
  return payload
}

// GET /v9/projects/{id} — the project's name and Git link, needed to start a
// branch deployment without re-uploading files.
export async function fetchVercelProject(config, { fetchImpl = fetch } = {}) {
  return vercelRequest(config, `/v9/projects/${encodeURIComponent(config.projectId)}`, { fetchImpl })
}

// POST /v13/deployments — starts a fresh production build of the branch, the
// same outcome a push to the branch produces through Vercel's Git integration.
// `forceNew=1` bypasses deployment de-duplication so the button always builds.
export async function createVercelDeployment(config, { ref = DEFAULT_REF, fetchImpl = fetch } = {}) {
  const project = await fetchVercelProject(config, { fetchImpl })
  const link = project?.link || {}
  const deployment = await vercelRequest(config, '/v13/deployments', {
    method: 'POST',
    query: { forceNew: 1 },
    body: {
      name: project?.name || config.projectId,
      target: 'production',
      gitSource: {
        type: link.type || 'github',
        ref,
        repoId: link.repoId,
        ...(link.org ? { org: link.org } : {}),
        ...(link.repo ? { repo: link.repo } : {}),
      },
    },
    fetchImpl,
  })
  return deployment
}

// GET /v13/deployments/{id} — the live state of one deployment.
export async function fetchVercelDeployment(config, deploymentId, { fetchImpl = fetch } = {}) {
  return vercelRequest(config, `/v13/deployments/${encodeURIComponent(deploymentId)}`, { fetchImpl })
}

// GET /v7/deployments — the project's production deployments, newest first.
export async function fetchVercelDeployments(config, { fetchImpl = fetch, limit = 20 } = {}) {
  const payload = await vercelRequest(config, '/v7/deployments', {
    query: { projectId: config.projectId, target: 'production', limit },
    fetchImpl,
  })
  return Array.isArray(payload.deployments) ? payload.deployments : []
}

// POST /v1/projects/{id}/rollback/{deploymentId} — promote a ready deployment.
export async function requestVercelRollback(config, deploymentId, { fetchImpl = fetch } = {}) {
  await vercelRequest(config, `/v1/projects/${encodeURIComponent(config.projectId)}/rollback/${encodeURIComponent(deploymentId)}`, {
    method: 'POST',
    body: {},
    fetchImpl,
  })
  return { rolledBackTo: deploymentId }
}

// A Vercel deployment exposes its state as `state` or `readyState` depending on
// the endpoint, and its commit across several metadata shapes.
export function summarizeDeployment(deployment) {
  if (!deployment) return null
  const sha = String(deployment?.meta?.githubCommitSha || deployment?.gitSource?.sha || deployment?.sha || '')
  const createdMs = Number(deployment?.createdAt ?? deployment?.created)
  return {
    id: String(deployment?.uid || deployment?.id || ''),
    state: String(deployment?.state || deployment?.readyState || 'UNKNOWN').toUpperCase(),
    url: deployment?.url ? `https://${deployment.url}` : (deployment?.inspectorUrl || ''),
    commitSha: sha,
    commitMessage: deployment?.meta?.githubCommitMessage || deployment?.meta?.gitCommitMessage || '',
    createdAt: Number.isFinite(createdMs) ? new Date(createdMs).toISOString() : (deployment?.createdAt || null),
    target: deployment?.target || 'production',
  }
}

export function createDeployHandler({
  createSupabaseClient = createClient,
  env = process.env,
  fetchImpl = fetch,
  now = () => Date.now(),
  logger = console,
} = {}) {
  return async function deployHandler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' })

    const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !serviceKey) return send(res, 503, { error: 'Vercel is missing its Supabase server settings.' })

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

    try {
      // Reports which server-side deployment credentials are present. Values are
      // never returned, only their presence, so the operator can see what the
      // deploy tooling will use.
      if (action === 'config') {
        const github = resolveDeployConfig(env)
        const vercel = resolveVercelConfig(env)
        return send(res, 200, {
          ok: true,
          config: {
            github: { token: Boolean(github.token), repo: github.repo, workflow: github.workflow, ref: github.ref },
            vercel: { token: Boolean(vercel.token), projectId: vercel.projectId, team: Boolean(vercel.teamId) },
          },
        })
      }

      if (action === 'history') {
        const vercel = resolveVercelConfig(env)
        if (!vercel.token || !vercel.projectId) {
          return send(res, 503, { error: 'Deployment history is not configured. Set VERCEL_TOKEN and VERCEL_PROJECT_ID on the server.' })
        }
        const deployments = await fetchVercelDeployments(vercel, { fetchImpl })
        return send(res, 200, { ok: true, deployments: deployments.map(summarizeDeployment) })
      }

      if (action === 'rollback') {
        const vercel = resolveVercelConfig(env)
        if (!vercel.token || !vercel.projectId) {
          return send(res, 503, { error: 'Rollback is not configured. Set VERCEL_TOKEN and VERCEL_PROJECT_ID on the server.' })
        }
        const deploymentId = String(body.deploymentId || '').trim()
        if (!deploymentId) return send(res, 400, { error: 'A deployment id is required to roll back.' })
        const result = await requestVercelRollback(vercel, deploymentId, { fetchImpl })
        return send(res, 200, { ok: true, rolledBackTo: result.rolledBackTo })
      }

      if (action === 'trigger') {
        const vercel = resolveVercelConfig(env)
        if (!vercel.token || !vercel.projectId) {
          return send(res, 503, { error: 'Automatic deployment is not configured. Set VERCEL_TOKEN and VERCEL_PROJECT_ID on the server.' })
        }
        const deployment = await createVercelDeployment(vercel, { ref: resolveDeployConfig(env).ref, fetchImpl })
        return send(res, 200, {
          ok: true,
          triggeredAt: new Date(now()).toISOString(),
          deployment: summarizeDeployment(deployment),
        })
      }

      if (action === 'status') {
        const vercel = resolveVercelConfig(env)
        if (!vercel.token || !vercel.projectId) {
          return send(res, 503, { error: 'Automatic deployment is not configured. Set VERCEL_TOKEN and VERCEL_PROJECT_ID on the server.' })
        }
        const deploymentId = String(body.deploymentId || '').trim()
        const deployment = deploymentId
          ? await fetchVercelDeployment(vercel, deploymentId, { fetchImpl })
          : (await fetchVercelDeployments(vercel, { fetchImpl, limit: 1 }))[0]
        return send(res, 200, { ok: true, deployment: summarizeDeployment(deployment) })
      }

      return send(res, 400, { error: 'Unknown deployment action.' })
    } catch (runError) {
      logger.error('Deployment request failed', { message: runError?.message })
      const described = runError?.service === 'vercel' ? describeVercelError(runError) : describeGithubError(runError)
      return send(res, described.status, { ok: false, error: described.error })
    }
  }
}

export default createDeployHandler()
