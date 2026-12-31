import { createClient } from '@supabase/supabase-js'
import { MaintenanceError, runRlsPolicyMaintenance } from '../rlsPolicyMaintenance.js'
import { DbHealthError, getDatabaseHealth } from '../dbHealth.js'
import { describeGithubError, dispatchWorkflow, resolveDeployConfig } from './deploy.js'
import { buildAppRelease, updateAppRelease } from './releaseStatus.js'

// Admin-only database maintenance endpoint behind the "DB Maintenance" page.
// Mirrors the strongest admin checks used by /api/admin/session: a Supabase
// Bearer token, an aal2 (MFA) session and the admin role, all verified
// server-side with the service-role key.
//
// Actions (POST body `action`):
//   refresh-rls-policies (default)  atomic RLS policy refresh
//   health                          read-only database health metrics
//   backup                          dispatch the nightly backup workflow
//   release-status                  check the latest app Release and publish it
//                                   if the repository has moved ahead
//   build-app                       build the next version's signed APK (web
//                                   build + cap sync + Gradle) and publish it
//
// Reached through the consolidated /api/admin/[...path] router.
const DEFAULT_BACKUP_WORKFLOW = 'backup.yml'

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  return res.status(status).json(body)
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' })

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const databaseUrl = process.env.SUPABASE_DB_URL
  if (!url || !serviceKey) return send(res, 503, { error: 'Vercel is missing its Supabase server settings.' })

  const token = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1]
  if (!token) return send(res, 401, { error: 'Sign in required.' })

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } })
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data?.user) return send(res, 401, { error: 'Sign in required.' })

  const { data: claimsData, error: claimsError } = await admin.auth.getClaims(token)
  if (claimsError || claimsData?.claims?.sub !== data.user.id) return send(res, 401, { error: 'Sign in required.' })
  if (claimsData.claims.aal !== 'aal2') {
    return send(res, 403, { error: 'Administrator multi-factor authentication is required.' })
  }

  const { data: isAdmin, error: roleError } = await admin.rpc('has_role', { _user_id: data.user.id, _role: 'admin' })
  if (roleError) {
    console.error('Admin role check failed', roleError)
    return send(res, 503, { error: 'Admin access could not be verified.' })
  }
  if (isAdmin !== true) return send(res, 403, { error: 'Admins only.' })

  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
  const action = String(body.action || 'refresh-rls-policies')

  // Only the database-direct actions need SUPABASE_DB_URL; the workflow and
  // release checks talk to GitHub and must work without it.
  if ((action === 'health' || action === 'refresh-rls-policies') && !databaseUrl) {
    return send(res, 503, { error: 'SUPABASE_DB_URL is not configured on the server.' })
  }

  if (action === 'health') {
    try {
      const health = await getDatabaseHealth({ connectionString: databaseUrl })
      return send(res, 200, { ok: true, health })
    } catch (healthError) {
      if (healthError instanceof DbHealthError) {
        return send(res, healthError.status, { ok: false, error: healthError.message })
      }
      console.error('Database health probe failed', healthError)
      return send(res, 500, { ok: false, error: 'Database health could not be read.' })
    }
  }

  if (action === 'backup') {
    const github = resolveDeployConfig(process.env)
    if (!github.token || !github.repo) {
      return send(res, 503, { error: 'The backup workflow is not configured. Set GITHUB_DEPLOY_TOKEN and GITHUB_DEPLOY_REPO on the server.' })
    }
    const workflow = String(process.env.GITHUB_BACKUP_WORKFLOW || DEFAULT_BACKUP_WORKFLOW).trim() || DEFAULT_BACKUP_WORKFLOW
    try {
      await dispatchWorkflow({ ...github, workflow })
      return send(res, 200, { ok: true, dispatched: true, workflow })
    } catch (dispatchError) {
      console.error('Backup dispatch failed', dispatchError)
      const described = describeGithubError(dispatchError)
      return send(res, described.status, { ok: false, error: described.error })
    }
  }

  if (action === 'release-status') {
    const github = resolveDeployConfig(process.env)
    if (!github.token || !github.repo) {
      return send(res, 503, { error: 'The app release check is not configured. Set GITHUB_DEPLOY_TOKEN and GITHUB_DEPLOY_REPO on the server.' })
    }
    try {
      const report = await updateAppRelease({ github, env: process.env })
      return send(res, 200, { ok: true, report })
    } catch (releaseError) {
      console.error('App release check failed', releaseError)
      const described = describeGithubError(releaseError)
      return send(res, described.status, { ok: false, error: described.error })
    }
  }

  if (action === 'build-app') {
    const github = resolveDeployConfig(process.env)
    if (!github.token || !github.repo) {
      return send(res, 503, { error: 'The app build is not configured. Set GITHUB_DEPLOY_TOKEN and GITHUB_DEPLOY_REPO on the server.' })
    }
    try {
      const version = String(body.version || '').trim()
      const report = await buildAppRelease({ github, env: process.env, version })
      return send(res, 200, { ok: true, report })
    } catch (buildError) {
      console.error('App build dispatch failed', buildError)
      if (buildError?.service === 'input') {
        return send(res, Number(buildError.status) || 400, { ok: false, error: buildError.message })
      }
      const described = describeGithubError(buildError)
      return send(res, described.status, { ok: false, error: described.error })
    }
  }

  if (action !== 'refresh-rls-policies') {
    return send(res, 400, { error: 'Unknown maintenance action.' })
  }

  try {
    const report = await runRlsPolicyMaintenance({ connectionString: databaseUrl, actorId: data.user.id })
    return send(res, 200, { ok: true, report })
  } catch (runError) {
    if (runError instanceof MaintenanceError) {
      return send(res, runError.status, { ok: false, error: runError.message, report: runError.report })
    }
    console.error('RLS policy maintenance failed', runError)
    return send(res, 500, { ok: false, error: 'The maintenance script failed unexpectedly.' })
  }
}
