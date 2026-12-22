import latestHandler from '../../server/apk/latest.js'
import streamHandler from '../../server/apk/stream.js'

// One Hobby-plan-friendly Serverless Function fronting the APK routes
// (/api/apk/latest, /api/apk/stream). Consolidating them keeps the URL space
// identical, so no frontend changes are needed while staying under Vercel's
// per-deployment function limit.
const ROUTES = {
  latest: latestHandler,
  stream: streamHandler,
}

// A streamed APK download may outlive the default function window; declaring a
// duration lets slow clients finish. The metadata route self-limits far below it.
export const config = { maxDuration: 60 }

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
