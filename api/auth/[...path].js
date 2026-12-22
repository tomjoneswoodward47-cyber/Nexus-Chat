import appwriteSessionHandler from '../../server/auth/appwriteSession.js'
import emailCodeHandler from '../../server/auth/emailCode.js'

// One serverless function fronting the auth routes, to stay under Vercel's
// per-deployment function limit:
//   POST /api/auth/appwrite-session -> verify an Appwrite session and link it
//        to the immutable Supabase identity
//   POST /api/auth/email-code       -> issue/verify Resend email codes
const ROUTES = {
  'appwrite-session': appwriteSessionHandler,
  'email-code': emailCodeHandler,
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
