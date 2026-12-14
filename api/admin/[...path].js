import sessionHandler from '../../server/admin/session.js'
import diagnosticsHandler from '../../server/admin/diagnostics.js'
import maintenanceHandler from '../../server/admin/maintenance.js'
import deployHandler from '../../server/admin/deploy.js'

// One Hobby-plan-friendly Serverless Function fronting the admin routes
// (/api/admin/session, /api/admin/diagnostics, /api/admin/maintenance,
// /api/admin/deploy). Consolidating them keeps the URL space identical, so no
// frontend changes are needed while staying under Vercel's per-deployment
// function limit.
const ROUTES = {
  session: sessionHandler,
  diagnostics: diagnosticsHandler,
  maintenance: maintenanceHandler,
  deploy: deployHandler,
}

export default async function handler(req, res) {
  const segments = Array.isArray(req.query.path) ? req.query.path : [req.query.path].filter(Boolean)
  const target = ROUTES[String(segments[0] || '')]
  if (!target) {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(404).json({ error: 'Not found.' })
  }
  return target(req, res)
}
