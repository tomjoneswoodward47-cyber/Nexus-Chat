// JS half of the `NexusPush` Capacitor plugin, plus the caller-side ring push.
//
// The native plugin (Swift `NexusPushPlugin.swift`, Java `NexusPushPlugin.java`)
// is reached through the global Capacitor bridge instead of an npm import, so
// this module is inert (isPushSupported() === false) on the web and in the test
// runner - mirroring src/lib/nativeCallBridge.js.
//
// Two directions:
//   * Callee: register the device token so the caller can reach this device, and
//     receive pushed incoming calls (including from a cold start) via the
//     `callNotification` event.
//   * Caller: POST /api/realtime/call so the server rings the callee's devices
//     with APNs/FCM (the actual wake-up), independent of the Realtime inbox.

export const NEXUS_PUSH_PLUGIN = 'NexusPush'
export const PUSH_TOKEN_EVENT = 'pushToken'
export const PUSH_CALL_EVENT = 'callNotification'
export const PUSH_CALL_ACTION_EVENT = 'callAction'
export const CALL_PUSH_ENDPOINT = '/api/realtime/call'
export const CALL_SUBSCRIPTIONS_TABLE = 'call_push_subscriptions'

function rawPlugin() {
  const plugin = globalThis.Capacitor?.Plugins?.[NEXUS_PUSH_PLUGIN]
  if (!plugin || typeof plugin.getToken !== 'function') return null
  return plugin
}

export function isPushSupported() {
  return Boolean(rawPlugin())
}

// Only a well-formed call payload is surfaced; anything else (a stale push, a
// non-call message on the same channel) is ignored so the caller cannot trick
// the app into ringing for junk.
export function normalizeIncomingCall(payload) {
  if (!payload || typeof payload !== 'object') return null
  if (payload.type && !['call', 'call_state'].includes(payload.type)) return null
  const callId = String(payload.callId || '').trim()
  const fromUserId = String(payload.fromUserId || '').trim()
  if (!callId || !fromUserId) return null
  return {
    callId,
    chatId: String(payload.chatId || '').trim(),
    fromUserId,
    fromName: String(payload.fromName || '').trim() || 'Contact',
    fromAvatar: payload.fromAvatar ? String(payload.fromAvatar) : null,
    kind: String(payload.kind || '').toLowerCase() === 'video' ? 'video' : 'voice',
    status: String(payload.status || (payload.type === 'call_state' ? 'ENDED' : 'RINGING')).toUpperCase(),
    seq: Number(payload.seq || 0),
    expiresAt: payload.expiresAt ? String(payload.expiresAt) : null,
  }
}

export async function requestNotificationPermission() {
  const plugin = rawPlugin()
  if (!plugin?.requestPermissions) return true
  try {
    const result = await plugin.requestPermissions()
    return Boolean(result?.granted)
  } catch {
    return false
  }
}

export async function getDeviceToken() {
  const plugin = rawPlugin()
  if (!plugin?.getToken) return null
  try {
    const result = await plugin.getToken()
    const token = String(result?.token || '').trim()
    if (!token) return null
    return { token, platform: String(result?.platform || 'unknown') }
  } catch {
    return null
  }
}

// Upserts the device token into call_push_subscriptions. RLS confines the row to
// the signed-in user (with check auth.uid() = user_id), so passing user_id here
// cannot register a device for anyone else.
export async function registerDeviceToken({ client, userId, token, platform }) {
  if (!client || !token || !platform) return false
  const { error } = await client
    .from(CALL_SUBSCRIPTIONS_TABLE)
    .upsert(
      {
        user_id: userId,
        platform,
        endpoint: token,
        p256dh: null,
        auth: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'platform,endpoint' },
    )
  if (error) throw error
  return true
}

export async function subscribeToPushEvents({ onToken, onCall, onAction } = {}) {
  const plugin = rawPlugin()
  if (!plugin?.addListener) return () => {}
  const handles = []
  if (onToken) {
    handles.push(await plugin.addListener(PUSH_TOKEN_EVENT, (data) => {
      const token = String(data?.token || '').trim()
      if (token) onToken({ token, platform: String(data?.platform || 'unknown') })
    }))
  }
  if (onCall) {
    handles.push(await plugin.addListener(PUSH_CALL_EVENT, (data) => {
      const call = normalizeIncomingCall(data)
      if (call) onCall(call)
    }))
  }
  if (onAction) {
    handles.push(await plugin.addListener(PUSH_CALL_ACTION_EVENT, (data) => {
      if (data && typeof data.type === 'string') onAction(data)
    }))
  }
  return () => {
    for (const handle of handles) {
      try { handle?.remove?.() } catch { /* listener already detached */ }
    }
  }
}

/**
 * Wires the whole callee side: asks for notification permission, registers the
 * device token (now and on every token refresh), and forwards incoming pushed
 * calls. Returns a stop function; a no-op when not running natively.
 */
export async function startCallPush({ client, getUserId, onCall, onAction, onToken } = {}) {
  if (!isPushSupported()) return () => {}

  await requestNotificationPermission()

  const register = async (token, platform) => {
    const userId = getUserId?.()
    if (client && userId && token) {
      try {
        await registerDeviceToken({ client, userId, token, platform })
      } catch (error) {
        console.error('Could not register the push device.', error)
      }
    }
    onToken?.({ token, platform })
  }

  const stop = await subscribeToPushEvents({
    onToken: ({ token, platform }) => register(token, platform),
    onCall,
    onAction,
  })

  const device = await getDeviceToken()
  if (device) await register(device.token, device.platform)

  return stop
}

/**
 * Caller side: asks the server to ring the callee's devices. Best-effort - the
 * caller's Realtime inbox ring is the primary path, this is the wake-up for a
 * backgrounded/suspended/terminated callee.
 *
 * @returns {Promise<{ok: boolean, status?: number, delivered?: number, queued?: number}>}
 */
export async function dispatchCallNotification({
  getAccessToken,
  userId,
  callId,
  chatId,
  kind,
  fromName,
  fromAvatar,
  status,
  seq,
  expiresAt,
  answeredBy,
  fetchImpl = fetch,
  endpoint = CALL_PUSH_ENDPOINT,
} = {}) {
  if (!userId || !callId || !getAccessToken) return { ok: false }
  let accessToken
  try {
    accessToken = await getAccessToken()
  } catch {
    return { ok: false }
  }
  if (!accessToken) return { ok: false }
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        userId,
        callId,
        chatId,
        kind,
        fromName,
        fromAvatar,
        status,
        seq,
        expiresAt,
        answeredBy,
      }),
    })
    if (!response.ok) return { ok: false, status: response.status }
    const body = await response.json().catch(() => ({}))
    return { ok: true, status: response.status, delivered: body.delivered, queued: body.queued }
  } catch {
    return { ok: false }
  }
}
