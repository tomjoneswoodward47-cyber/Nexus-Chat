import { createClient } from '@supabase/supabase-js'
import { SchemaRunnerError, runSchemaScript } from '../schemaRunner.js'
import { ensureSchema } from './provision.js'

// Admin-only: executes an administrator-authored SQL script against the
// production database behind the "DB Schemas" page. Mirrors the strongest admin
// checks used by /api/admin/session and /api/admin/maintenance: a Supabase
// Bearer token, an aal2 (MFA) session and the admin role, all verified
// server-side with the service-role key.
//
// The script only runs when the request carries an explicit confirmation flag,
// and it runs inside one transaction (see server/schemaRunner.js).
//
// Reached through the consolidated /api/admin/[...path] router.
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
  if (!databaseUrl) return send(res, 503, { error: 'SUPABASE_DB_URL is not configured on the server.' })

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
  if (body.confirm !== true) {
    return send(res, 400, { error: 'Confirmation is required before a script can run.' })
  }

  // "Ensure" applies the canonical, idempotent schema (creating anything
  // missing), re-verifies the required objects and provisions object storage.
  // The action always returns a per-provider report; `ensured` states whether
  // every provider verified, while transport errors (a failed SQL run, a
  // missing bundled file) surface as ok:false so the caller can react.
  if (body.action === 'ensure') {
    try {
      const result = await ensureSchema({ databaseUrl, actorId: data.user.id })
      return send(res, 200, { ok: true, ensured: result.ok, providers: result.providers })
    } catch (ensureError) {
      if (ensureError instanceof SchemaRunnerError) {
        return send(res, ensureError.status, { ok: false, error: ensureError.message, report: ensureError.report })
      }
      console.error('Schema ensure failed', ensureError)
      return send(res, 500, { ok: false, error: 'The schema ensure action failed unexpectedly.' })
    }
  }

  const script = typeof body.script === 'string' ? body.script : ''
  if (!script.trim()) return send(res, 400, { error: 'The script is empty.' })

  try {
    const report = await runSchemaScript({ connectionString: databaseUrl, actorId: data.user.id, script })
    return send(res, 200, { ok: true, report })
  } catch (runError) {
    if (runError instanceof SchemaRunnerError) {
      return send(res, runError.status, { ok: false, error: runError.message, report: runError.report })
    }
    console.error('Schema script failed', runError)
    return send(res, 500, { ok: false, error: 'The script failed unexpectedly.' })
  }
}
