// Client wiring for the opt-in Centrifugo realtime transport.
//
// This is the production consumer of `VITE_REALTIME_URL`. It mints a connection
// token plus per-channel subscription tokens from the app server
// (POST /api/realtime/token, signed with CENTRIFUGO_TOKEN_HMAC_SECRET) and joins
// the signed-in user's call inbox so an incoming call can reach a backgrounded
// device. Everything here is inert when `VITE_REALTIME_URL` is unset, so the
// default Supabase Realtime signalling keeps working unchanged.
//
// See docs/calling-notifications.md and server/realtime/README.md.

import { createRealtimeSignaling } from './realtimeSignaling.js'
import { inboxChannelName } from './callSignaling.js'

export const REALTIME_TOKEN_ENDPOINT = '/api/realtime/token'

function trim(value) {
  return String(value ?? '').trim()
}

// Resolves the Centrifugo WebSocket endpoint from the browser environment.
// Only a well-formed `ws://`/`wss://` URL is accepted, so a malformed override
// degrades to "not configured" instead of breaking the connection attempt.
export function resolveRealtimeUrl(env = import.meta.env) {
  const raw = trim(env?.VITE_REALTIME_URL)
  return /^wss?:\/\/\S+$/i.test(raw) ? raw : ''
}

export function isRealtimeClientConfigured(env = import.meta.env) {
  return Boolean(resolveRealtimeUrl(env))
}

// Fetches the connection token and per-channel subscription tokens for the
// signed-in user. Never throws: a failed token fetch degrades to an empty result
// so the realtime transport stays disconnected rather than interrupting the app.
export async function fetchRealtimeTokens({
  getAccessToken,
  fetchImpl = fetch,
  endpoint = REALTIME_TOKEN_ENDPOINT,
} = {}) {
  const empty = { token: '', subscriptions: {} }
  if (typeof getAccessToken !== 'function') return empty
  let accessToken
  try {
    accessToken = await getAccessToken()
  } catch {
    return empty
  }
  if (!accessToken) return empty
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: '{}',
    })
    if (!response?.ok) return empty
    const body = await response.json()
    const subscriptions = body?.subscriptions && typeof body.subscriptions === 'object' ? body.subscriptions : {}
    return { token: trim(body?.token), subscriptions }
  } catch {
    return empty
  }
}

// The inbox relay carries the same `{ event, payload }` envelope the Supabase
// broadcast uses, so one handler set serves both transports. A publication with
// no event envelope is rejected so a stray message cannot trigger a ring.
export function routeInboxPublication(data) {
  if (!data || typeof data !== 'object') return null
  const event = trim(data.event)
  if (!event) return null
  const payload = data.payload && typeof data.payload === 'object' ? data.payload : {}
  return { event, payload }
}

/**
 * Starts the realtime client and joins the user's call inbox.
 *
 * @param {object} options
 * @param {() => Promise<string>} options.getAccessToken Supabase access token.
 * @param {string} options.userId Signed-in user id (the inbox channel owner).
 * @param {Record<string, (payload: object) => void>} [options.handlers] Inbox
 *   event handlers keyed by call event name (ring/ready/decline/busy/hangup).
 * @param {string} [options.endpoint] Token endpoint override (tests).
 * @param {object} [options.env] Environment override (defaults import.meta.env).
 * @param {() => Promise<any>} [options.centrifugeFactory] Transport override (tests).
 * @returns {Promise<{signaling: object, stop: () => void} | null>} A handle, or
 *   null when the client is not configured (the default).
 */
export async function startRealtimeInbox({
  getAccessToken,
  userId,
  handlers = {},
  fetchImpl = fetch,
  endpoint = REALTIME_TOKEN_ENDPOINT,
  env = import.meta.env,
  centrifugeFactory,
} = {}) {
  const url = resolveRealtimeUrl(env)
  const id = trim(userId)
  if (!url || !id) return null

  const initialTokens = await fetchRealtimeTokens({ getAccessToken, fetchImpl, endpoint })
  if (!initialTokens.token) return null

  let initialTokenUsed = false
  const signaling = createRealtimeSignaling({
    url,
    fetchTokens: async () => {
      if (!initialTokenUsed) {
        initialTokenUsed = true
        return initialTokens
      }
      return fetchRealtimeTokens({ getAccessToken, fetchImpl, endpoint })
    },
    ...(centrifugeFactory ? { centrifugeFactory } : {}),
  })
  await signaling.start()
  await signaling.subscribe(inboxChannelName(id), (data) => {
    const routed = routeInboxPublication(data)
    const handler = routed ? handlers[routed.event] : null
    if (typeof handler === 'function') handler(routed.payload)
  })
  return { signaling, stop: () => signaling.stop() }
}
