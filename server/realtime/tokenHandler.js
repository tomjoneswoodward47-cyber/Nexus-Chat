// Server endpoint that mints Centrifugo tokens for a signed-in Supabase user.
//
// The browser/WebView authenticates with its Supabase access token; the server
// resolves the caller and returns a connection token plus a subscription token
// for each channel that user may join (their call inbox and presence channel).
// The HMAC secret never leaves the server, so a client can only obtain tokens
// for its own channels.
//
// Mounted at POST /api/realtime/token.
import { createClient } from '@supabase/supabase-js'
import { buildTokenResponse } from './centrifugoToken.js'

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  return res.status(status).json(body)
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string') return JSON.parse(req.body)
  return {}
}

// Only same-origin browser requests and native WebView requests (no Origin)
// may mint tokens; this blocks a third-party page from minting on the user's
// behalf with their cookie-less Bearer token.
function requestOriginIsValid(req) {
  const origin = req.headers.origin
  if (!origin) return true
  const host = req.headers.host
  if (!host) return false
  try {
    const parsed = new URL(origin)
    return parsed.host === host && (parsed.protocol === 'https:' || parsed.hostname === 'localhost')
  } catch {
    return false
  }
}

function createAdminClient(url, serviceRoleKey) {
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

export function createRealtimeTokenHandler({ adminClientFactory = createAdminClient } = {}) {
  return async function realtimeTokenHandler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return send(res, 405, { error: 'Method not allowed.' })
    }
    if (!requestOriginIsValid(req)) return send(res, 403, { error: 'Invalid request origin.' })

    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const secret = process.env.CENTRIFUGO_TOKEN_HMAC_SECRET
    if (!supabaseUrl || !serviceRoleKey) {
      return send(res, 503, { error: 'Realtime signaling is not configured on the server.' })
    }
    if (!secret) {
      return send(res, 503, { error: 'The realtime signaling secret is not configured on the server.' })
    }

    try {
      readBody(req)
    } catch {
      return send(res, 400, { error: 'Invalid request body.' })
    }

    const token = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1]
    if (!token) return send(res, 401, { error: 'Authentication required.' })

    const admin = adminClientFactory(supabaseUrl, serviceRoleKey)
    const { data, error } = await admin.auth.getUser(token)
    if (error || !data?.user) return send(res, 401, { error: 'Invalid or expired session.' })

    const payload = buildTokenResponse({ secret, userId: data.user.id })
    return send(res, 200, payload)
  }
}

export default createRealtimeTokenHandler()
