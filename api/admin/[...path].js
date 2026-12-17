import sessionHandler from '../../server/admin/session.js'
import diagnosticsHandler from '../../server/admin/diagnostics.js'
import maintenanceHandler from '../../server/admin/maintenance.js'
import deployHandler from '../../server/admin/deploy.js'
import schemaHandler from '../../server/admin/schema.js'
import environmentHandler from '../../server/admin/environment.js'

// One Hobby-plan-friendly Serverless Function fronting the admin routes
// (/api/admin/session, /api/admin/diagnostics, /api/admin/maintenance,
// /api/admin/deploy, /api/admin/schema, /api/admin/environment). Consolidating them keeps the URL space
// identical, so no frontend changes are needed while staying under Vercel's
// per-deployment function limit.
const ROUTES = {
  session: sessionHandler,
  diagnostics: diagnosticsHandler,
  maintenance: maintenanceHandler,
  deploy: deployHandler,
  schema: schemaHandler,
  environment: environmentHandler,
}

export default async function handler(req, res) {
  // Vercel exposes a `[...path].js` catch-all as req.query['...path'] (a string
  // when there is a single segment); the Cloudflare worker shim sets
  // req.query.path as an array. Normalise both to an array of segments.
  const rawPath = req.query['...path'] ?? req.query.path
  const segments = Array.isArray(rawPath) ? rawPath.filter(Boolean) : String(rawPath || '').split('/').filter(Boolean)
  const target = ROUTES[String(segments[0] || '')]
  if (!target) {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(404).json({ error: 'Not found.' })
  }
  return target(req, res)
}
