import { createClient } from '@supabase/supabase-js'

// Admin-only: drives the production deployment workflow from the app.
//
// It dispatches .github/workflows/deploy-production.yml through the GitHub
// Actions API (workflow_dispatch), then reports the live run state so the admin
// deploy button can show real-time progress and a clear success/error result.
// The workflow itself keeps every gate (lint + project rules, the full test
// suite, environment validation, a production build and the self-verifying
// Vercel deploy with rollback), so the button can only start the same pipeline a
// push to main would.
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

async function githubRequest(config, pathname, { method = 'GET', query, body, fetchImpl = fetch } = {}) {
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
    throw error
  }
  return payload
}

export function workflowId(config) {
  return `${config.repo}/${config.workflow}`
}

// POST /repos/{repo}/actions/workflows/{workflow}/dispatches — returns 204 with
// no body on success.
export async function dispatchWorkflow(config, { fetchImpl = fetch } = {}) {
  await githubRequest(config, `/actions/workflows/${encodeURIComponent(config.workflow)}/dispatches`, {
    method: 'POST',
    body: { ref: config.ref },
    fetchImpl,
  })
  return { dispatched: true, workflow: config.workflow, ref: config.ref }
}

export async function fetchLatestRun(config, { fetchImpl = fetch } = {}) {
  const payload = await githubRequest(config, `/actions/workflows/${encodeURIComponent(config.workflow)}/runs`, {
    query: { event: 'workflow_dispatch', per_page: 5 },
    fetchImpl,
  })
  const runs = Array.isArray(payload.workflow_runs) ? payload.workflow_runs : []
  return runs[0] || null
}

export async function fetchRun(config, runId, { fetchImpl = fetch } = {}) {
  return githubRequest(config, `/actions/runs/${encodeURIComponent(runId)}`, { fetchImpl })
}

export async function fetchRunSteps(config, runId, { fetchImpl = fetch } = {}) {
  try {
    const payload = await githubRequest(config, `/actions/runs/${encodeURIComponent(runId)}/jobs`, { fetchImpl })
    return (Array.isArray(payload.jobs) ? payload.jobs : []).flatMap((job) => Array.isArray(job.steps) ? job.steps : [])
  } catch {
    // Step detail is best-effort: the run's own status is authoritative.
    return []
  }
}

// Normalises a GitHub Actions run into the shape the deploy button renders.
export function summarizeRun(run, steps = []) {
  if (!run) return null
  const list = steps.map((step) => ({
    name: step?.name || 'Step',
    status: step?.status || 'unknown',
    conclusion: step?.conclusion || null,
  }))
  const completed = list.filter((step) => step.status === 'completed').length
  const current = list.find((step) => step.status === 'in_progress') || null
  return {
    id: run.id ? String(run.id) : null,
    url: run.html_url || '',
    status: run.status || 'unknown',
    conclusion: run.conclusion || null,
    runNumber: run.run_number ?? null,
    createdAt: run.created_at || null,
    updatedAt: run.updated_at || null,
    steps: list,
    progress: {
      total: list.length,
      completed,
      current: current ? current.name : null,
    },
  }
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

    const config = resolveDeployConfig(env)
    if (!config.token || !config.repo) {
      return send(res, 503, { error: 'Automatic deployment is not configured. Set GITHUB_DEPLOY_TOKEN and GITHUB_DEPLOY_REPO on the server.' })
    }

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
      if (action === 'trigger') {
        await dispatchWorkflow(config, { fetchImpl })
        // The dispatch endpoint returns no run id, so report the newest run for
        // the workflow. The button keeps polling `status` until it appears.
        const run = await fetchLatestRun(config, { fetchImpl })
        const steps = run?.id ? await fetchRunSteps(config, run.id, { fetchImpl }) : []
        return send(res, 200, { ok: true, dispatchedAt: new Date(now()).toISOString(), run: summarizeRun(run, steps) })
      }

      if (action === 'status') {
        const runId = body.runId ? String(body.runId).replace(/[^0-9]/g, '') : ''
        const run = runId ? await fetchRun(config, runId, { fetchImpl }) : await fetchLatestRun(config, { fetchImpl })
        const steps = run?.id ? await fetchRunSteps(config, run.id, { fetchImpl }) : []
        return send(res, 200, { ok: true, run: summarizeRun(run, steps) })
      }

      return send(res, 400, { error: 'Unknown deployment action.' })
    } catch (runError) {
      logger.error('Deployment dispatch failed', { message: runError?.message })
      const described = describeGithubError(runError)
      return send(res, described.status, { ok: false, error: described.error })
    }
  }
}

export default createDeployHandler()
