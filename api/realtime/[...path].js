import tokenHandler from '../../server/realtime/tokenHandler.js'
import callPushHandler from '../../server/realtime/callPushHandler.js'

// One serverless function fronting the realtime routes, to stay under Vercel's
// per-deployment function limit:
//   POST /api/realtime/token  -> mint Centrifugo connection/subscription tokens
//   POST /api/realtime/call   -> ring a callee's registered devices (APNs/FCM)
const ROUTES = {
  token: tokenHandler,
  call: callPushHandler,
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
