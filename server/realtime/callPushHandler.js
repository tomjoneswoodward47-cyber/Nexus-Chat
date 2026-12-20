// Server endpoint that rings a callee's registered devices for an incoming call.
//
// The caller authenticates with their Supabase access token; the server resolves
// the target's push subscriptions and fans out an APNs/FCM alert, recording one
// call_push_deliveries row per device for delivery tracking. When a provider is
// not configured (or a device has no sender) the row is stored as 'queued', so
// nothing is silently dropped and a retry job can pick it up later.
//
// Mounted at POST /api/realtime/call.
import { createClient } from '@supabase/supabase-js'
import { createPushSenders, dispatchCallPush, normalizeKind, pushSendersConfigured } from '../push/dispatch.js'

const DELIVERY_TABLE = 'call_push_deliveries'
const SUBSCRIPTION_TABLE = 'call_push_subscriptions'
const MAX_TEXT = 200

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

function clip(value) {
  return String(value ?? '').trim().slice(0, MAX_TEXT)
}

function createAdminClient(url, serviceRoleKey) {
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

export function createCallPushHandler({
  adminClientFactory = createAdminClient,
  sendersFactory = createPushSenders,
} = {}) {
  return async function callPushHandler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return send(res, 405, { error: 'Method not allowed.' })
    }
    if (!requestOriginIsValid(req)) return send(res, 403, { error: 'Invalid request origin.' })

    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !serviceRoleKey) {
      return send(res, 503, { error: 'Push delivery is not configured on the server.' })
    }

    let body
    try {
      body = readBody(req)
    } catch {
      return send(res, 400, { error: 'Invalid request body.' })
    }

    const token = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1]
    if (!token) return send(res, 401, { error: 'Authentication required.' })

    const admin = adminClientFactory(supabaseUrl, serviceRoleKey)
    const { data: authData, error: authError } = await admin.auth.getUser(token)
    if (authError || !authData?.user) return send(res, 401, { error: 'Invalid or expired session.' })

    const targetUserId = clip(body.userId || body.peerUserId)
    const callId = clip(body.callId)
    const chatId = clip(body.chatId)
    const kind = normalizeKind(body.kind)
    if (!targetUserId || !callId) {
      return send(res, 400, { error: 'A target user id and call id are required.' })
    }
    if (targetUserId === authData.user.id) {
      return send(res, 400, { error: 'A call cannot be pushed to the caller.' })
    }

    const senders = sendersFactory()
    if (!pushSendersConfigured(senders)) {
      return send(res, 503, { error: 'Push delivery is not configured on the server.' })
    }

    const { data: subscriptions, error: subscriptionError } = await admin
      .from(SUBSCRIPTION_TABLE)
      .select('platform, endpoint')
      .eq('user_id', targetUserId)
      .in('platform', ['android', 'ios'])
    if (subscriptionError) {
      console.error('Could not load call push subscriptions', subscriptionError.message)
      return send(res, 500, { error: 'Could not load the target device list.' })
    }

    const call = {
      callId,
      chatId,
      fromUserId: authData.user.id,
      fromName: clip(body.fromName) || 'Nexus user',
      fromAvatar: clip(body.fromAvatar),
      kind,
      status: String(body.status || 'RINGING').toUpperCase(),
      seq: Number(body.seq || (body.status ? 0 : 1)),
      expiresAt: String(body.expiresAt || ''),
      answeredBy: body.answeredBy || null,
    }

    const rows = []
    // APNs 410 (and FCM 404) means the token is permanently dead: the device
    // uninstalled the app or the token rotated. Prune it so the next call does
    // not fan out to a device that can never receive the alert.
    const staleEndpoints = []
    const summary = await dispatchCallPush({
      call,
      subscriptions: subscriptions || [],
      senders,
      onResult: (entry) => {
        rows.push({
          call_id: entry.callId,
          user_id: targetUserId,
          from_user_id: authData.user.id,
          platform: entry.platform,
          status: entry.status,
          attempts: 1,
          provider_id: entry.providerId,
          http_status: entry.httpStatus,
          error: entry.error,
        })
        if (entry.unregistered && entry.deviceToken && entry.platform) {
          staleEndpoints.push({ platform: entry.platform, endpoint: entry.deviceToken })
        }
      },
    })

    if (rows.length) {
      const { error: recordError } = await admin.from(DELIVERY_TABLE).insert(rows)
      if (recordError) console.error('Could not record call push deliveries', recordError.message)
    }

    for (const stale of staleEndpoints) {
      try {
        const { error: pruneError } = await admin
          .from(SUBSCRIPTION_TABLE)
          .delete()
          .eq('user_id', targetUserId)
          .eq('platform', stale.platform)
          .eq('endpoint', stale.endpoint)
        if (pruneError) console.error('Could not prune an unregistered call push subscription', pruneError.message)
      } catch (error) {
        // Pruning a dead token must never fail the delivery response.
        console.error('Could not prune an unregistered call push subscription', error?.message || error)
      }
    }

    return send(res, 200, {
      callId,
      delivered: summary.sent,
      queued: summary.queued,
      failed: summary.failed,
      devices: summary.total,
    })
  }
}

export default createCallPushHandler()
