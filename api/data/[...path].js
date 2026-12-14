import gatewayHandler from '../../server/data/gateway.js'
import profileHandler from '../../server/data/profile.js'
import scanFileHandler from '../../server/data/scan-file.js'

// One Hobby-plan-friendly Serverless Function fronting the user-data routes
// (/api/data/gateway, /api/data/profile, /api/data/scan-file). Consolidating
// them keeps the URL space identical, so no frontend changes are needed while
// staying under Vercel's per-deployment function limit.
const ROUTES = {
  gateway: gatewayHandler,
  profile: profileHandler,
  'scan-file': scanFileHandler,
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
