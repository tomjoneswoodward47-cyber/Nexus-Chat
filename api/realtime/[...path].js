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
  const segments = Array.isArray(req.query.path) ? req.query.path : [req.query.path].filter(Boolean)
  const target = ROUTES[String(segments[0] || '')]
  if (!target) {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(404).json({ error: 'Not found.' })
  }
  return target(req, res)
}
