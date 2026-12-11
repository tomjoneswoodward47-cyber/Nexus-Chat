// Server endpoint that mints a signalling JWT for a signed-in user.
//
// The self-hosted signalling backend (backend/) requires a signed token to
// register when ALLOW_ANONYMOUS=false. The browser/WebView authenticates here
// with its Supabase access token; the server resolves the caller and returns a
// short-lived HS256 JWT signed with the shared JWT_SECRET, which the backend
// verifies on register/reconnect. The secret never leaves the server, so a
// client can only obtain a token bound to its own identity.
//
// Mounted at POST /api/signaling/token.
import { createClient } from '@supabase/supabase-js'
import { buildSignalingTokenResponse } from './signalingToken.js'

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

export function createSignalingTokenHandler({ adminClientFactory = createAdminClient } = {}) {
  return async function signalingTokenHandler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return send(res, 405, { error: 'Method not allowed.' })
    }
    if (!requestOriginIsValid(req)) return send(res, 403, { error: 'Invalid request origin.' })

    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const secret = process.env.JWT_SECRET
    if (!supabaseUrl || !serviceRoleKey) {
      return send(res, 503, { error: 'Signalling is not configured on the server.' })
    }
    if (!secret) {
      return send(res, 503, { error: 'The signalling token secret is not configured on the server.' })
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

    const payload = buildSignalingTokenResponse({ secret, userId: data.user.id })
    return send(res, 200, payload)
  }
}

export default createSignalingTokenHandler()
