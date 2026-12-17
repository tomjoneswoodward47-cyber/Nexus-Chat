// Opt-in client for the self-hosted Node/TypeScript signalling server under
// `backend/`. Mirrors realtimeClient.js — it stays completely inert unless
// `VITE_SIGNALING_URL` is a well-formed ws(s) URL, so the default Supabase
// Realtime signalling keeps working unchanged when it is unset.
//
// Where the Centrifugo client (realtimeSignaling.js) is a dumb relay, this
// server is stateful: it registers the user, tracks presence, owns the call
// state machine, relays the WebRTC handshake, and mints LiveKit room tokens.
// This adapter speaks that wire protocol and translates it to the same call
// vocabulary CallContext already uses (`ring/ready/decline/busy/hangup` plus
// `offer/answer/ice`), so the orchestration needs no new handlers.
//
// The transport is injectable so the module is unit-testable without a socket.

import { CALL_EVENTS, CALL_KINDS, buildRingPayload, normalizeCallKind } from './callSignaling.js'

// Browser and Node both expose a global WebSocket; tests inject a fake.
const SOCKET_OPEN = 1

export function resolveSignalingUrl(env = import.meta.env) {
  const raw = String(env?.VITE_SIGNALING_URL ?? '').trim()
  return /^wss?:\/\/\S+$/i.test(raw) ? raw : ''
}

export function isBackendSignalingConfigured(env = import.meta.env) {
  return Boolean(resolveSignalingUrl(env))
}

// The app server endpoint that mints a signalling JWT for the signed-in user.
// The token is required by the backend when ALLOW_ANONYMOUS=false.
export const SIGNALING_TOKEN_ENDPOINT = '/api/signaling/token'

// Fetches a signalling token for the signed-in user. Never throws: a failed
// fetch degrades to an empty string so the socket can still attempt a
// (development) anonymous registration rather than refusing to connect.
export async function fetchSignalingToken({
  getAccessToken,
  fetchImpl = fetch,
  endpoint = SIGNALING_TOKEN_ENDPOINT,
} = {}) {
  if (typeof getAccessToken !== 'function') return ''
  let accessToken
  try {
    accessToken = await getAccessToken()
  } catch {
    return ''
  }
  if (!accessToken) return ''
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: '{}',
    })
    if (!response?.ok) return ''
    const body = await response.json()
    return String(body?.token ?? '').trim()
  } catch {
    return ''
  }
}

// Backend `call:incoming { call }` -> the inbox `ring` payload CallContext
// reads. The call id is carried through verbatim: in this transport the caller
// owns the id (it is sent on `call:invite`), so both ends agree on it.
export function ringPayloadFromCall(call) {
  if (!call || typeof call !== 'object') return null
  const callId = String(call.id ?? '').trim()
  const fromUserId = String(call.from ?? '').trim()
  if (!callId || !fromUserId) return null
  return buildRingPayload({
    callId,
    chatId: call.topic || '',
    kind: call.video ? CALL_KINDS.VIDEO : CALL_KINDS.VOICE,
    caller: { id: fromUserId, name: 'Nexus user', avatar: null },
    seq: call.seq,
    expiresAt: call.expiresAt,
    status: call.status,
  })
}

// Backend `call:state { call }` -> the inbox control event it implies. A
// `ringing` state is a no-op (the caller is already ringing); an `accepted`
// state is the caller's cue to send its offer.
const STATE_EVENT = {
  ringing: CALL_EVENTS.RINGING,
  accepted: CALL_EVENTS.READY,
  declined: CALL_EVENTS.DECLINE,
  busy: CALL_EVENTS.BUSY,
  canceled: CALL_EVENTS.CANCEL,
  missed: CALL_EVENTS.HANGUP,
  ended: CALL_EVENTS.HANGUP,
}

export function controlFromCallState(call) {
  if (!call || typeof call !== 'object') return null
  const callId = String(call.id ?? '').trim()
  const event = STATE_EVENT[call.state]
  if (!callId || !event) return null
  return {
    event,
    payload: {
      callId,
      seq: Number(call.seq || 0),
      status: call.status,
      answeredBy: call.answeredBy || null,
      expiresAt: call.expiresAt || null,
    },
  }
}

/**
 * The handle returned by `createBackendSignaling`.
 *
 * @typedef {object} SignalingHandle
 * @property {() => void} start Connect (or reconnect) the socket.
 * @property {() => void} stop Close the socket and cancel timers.
 * @property {(type: string, payload?: object) => boolean} send Raw frame write.
 * @property {(peerId: string, event: string, payload?: object) => Promise<boolean>} sendInbox
 *   Map an inbox control event (ring/ready/decline/busy/hangup) onto the wire.
 * @property {(event: string, payload?: object) => Promise<boolean>} sendCall
 *   Map a per-call handshake event (offer/answer/ice/media) onto the wire.
 * @property {() => boolean} listPresence Request the current presence list.
 * @property {(room: string, group?: boolean) => boolean} requestRoomToken Mint a room token.
 * @property {() => string} getState Current connection state.
 * @property {() => boolean} isReady Whether the socket has registered.
 */

/**
 * Creates and connects the signalling client.
 *
 * @param {object} options
 * @param {string} options.url Signalling WebSocket endpoint (ws:// or wss://).
 * @param {string} options.userId Signed-in user id this socket registers as.
 * @param {string|null} [options.displayName] Optional display name for presence.
 * @param {any} [options.WebSocketImpl] WebSocket constructor override (tests).
 * @param {number} [options.reconnectMs] Delay between reconnect attempts.
 * @param {() => Promise<string>} [options.getAccessToken] Supabase access
 *   token source; when provided the adapter mints a signalling token and
 *   registers with it (required when the backend runs with ALLOW_ANONYMOUS
 *   false). Without it the client registers anonymously (development only).
 * @param {() => Promise<string>} [options.tokenFetcher] Direct token source
 *   override (tests); takes precedence over getAccessToken.
 * @param {typeof fetch} [options.fetchImpl] Fetch override (tests).
 * @param {string} [options.tokenEndpoint] Token endpoint override (tests).
 * @param {boolean} [options.requestTurn] Ask the server for short-lived TURN
 *   credentials once registered (coturn `use-auth-secret`), delivered to the
 *   `onTurnCredentials` handler.
 * @param {Record<string, (payload: object) => void>} [options.handlers] Inbound
 *   handlers keyed by call event (ring/ready/decline/busy/hangup/offer/answer/
 *   ice/media) plus onRegistered/onPresence/onToken/onRoomToken/onError.
 * @returns {SignalingHandle|null} A handle, or null when not configured.
 */
export function createBackendSignaling({
  url,
  userId,
  displayName = null,
  WebSocketImpl,
  reconnectMs = 2000,
  handlers = {},
  getAccessToken,
  tokenFetcher,
  requestTurn = false,
  fetchImpl = fetch,
  tokenEndpoint = SIGNALING_TOKEN_ENDPOINT,
} = {}) {
  const endpoint = resolveSignalingUrl({ VITE_SIGNALING_URL: url })
  const id = String(userId ?? '').trim()
  if (!endpoint || !id) return null

  const WS = WebSocketImpl || globalThis.WebSocket
  // Only fetched when a token source is provided; otherwise the client
  // registers anonymously, which the backend accepts in development only.
  const fetchToken = typeof tokenFetcher === 'function'
    ? tokenFetcher
    : (typeof getAccessToken === 'function'
        ? () => fetchSignalingToken({ getAccessToken, fetchImpl, endpoint: tokenEndpoint })
        : null)
  const outbox = []
  let socket = null
  let state = 'idle'
  let registered = false
  let stopped = false
  let reconnectTimer = null
  let tokenTimer = null
  let generation = 0
  let authRetried = false

  const setState = (next) => {
    state = next
    handlers.onState?.(next)
  }

  function rawSend(obj) {
    if (!socket || socket.readyState !== SOCKET_OPEN) return false
    try {
      socket.send(JSON.stringify(obj))
      return true
    } catch {
      return false
    }
  }

  // Writes immediately once registered; otherwise queues so a message emitted
  // during (re)connect is delivered once the socket is ready, in order.
  function send(type, payload) {
    const obj = payload === undefined ? { type } : { type, payload }
    if (registered && rawSend(obj)) return true
    outbox.push(obj)
    return false
  }

  function flushOutbox() {
    if (!registered) return
    while (outbox.length) {
      const obj = outbox[0]
      if (!rawSend(obj)) return
      outbox.shift()
    }
  }

  function dispatch(message) {
    switch (message?.type) {
      case 'registered':
        registered = true
        handlers.onRegistered?.(message.payload)
        flushOutbox()
        // Ask for short-lived TURN credentials once per (re)connection, so the
        // next call can relay media even behind a strict NAT.
        if (requestTurn) send('turn:credentials', {})
        return
      case 'token':
        // The server mints a signalling JWT and reports its lifetime; refresh
        // just before it expires so a long-lived session never presents an
        // expired token (which would drop the socket on the next reconnect).
        handlers.onToken?.(message.payload)
        scheduleTokenRefresh(message.payload?.expiresIn)
        return
      case 'presence':
        handlers.onPresence?.(message.payload?.onlineUsers || [])
        return
      case 'call:incoming': {
        const ring = ringPayloadFromCall(message.payload?.call)
        if (ring) handlers[CALL_EVENTS.RING]?.(ring)
        return
      }
      case 'call:state': {
        const control = controlFromCallState(message.payload?.call)
        if (control) handlers[control.event]?.(control.payload)
        return
      }
      case 'sdp': {
        const payload = message.payload || {}
        if (!payload.sdp) return
        if (payload.sdp.type === 'offer') {
          handlers[CALL_EVENTS.OFFER]?.({ callId: payload.callId, sdp: payload.sdp, kind: payload.kind })
        } else {
          handlers[CALL_EVENTS.ANSWER]?.({ callId: payload.callId, sdp: payload.sdp, kind: payload.kind })
        }
        return
      }
      case 'ice': {
        const payload = message.payload || {}
        if (payload.candidate) handlers[CALL_EVENTS.ICE]?.({ callId: payload.callId, candidate: payload.candidate })
        return
      }
      case 'media': {
        const payload = message.payload || {}
        if (payload.callId) handlers[CALL_EVENTS.MEDIA]?.(payload)
        return
      }
      case 'room:token':
        handlers.onRoomToken?.(message.payload)
        return
      case 'turn:credentials':
        handlers.onTurnCredentials?.(message.payload)
        return
      case 'error': {
        const payload = message.payload || {}
        handlers.onError?.(payload)
        // The token was rejected (expired/rotated): re-mint once and register
        // again, so a session that outlives its token self-heals without a
        // reload. Guarded so a persistently rejected token cannot spin.
        if (payload.code === 'unauthorized' && fetchToken && !authRetried) {
          authRetried = true
          void sendRegisterWithToken(generation)
        }
        return
      }
      default:
        return
    }
  }

  function onMessage(event) {
    const raw = typeof event?.data === 'string' ? event.data : ''
    if (!raw) return
    try {
      dispatch(JSON.parse(raw))
    } catch {
      // A malformed frame is ignored rather than breaking the socket.
    }
  }

  function onOpen(gen) {
    setState('open')
    // A fresh connection starts a fresh auth cycle.
    authRetried = false
    if (!fetchToken) {
      // No token source: register anonymously (development only).
      rawSend({ type: 'register', payload: { userId: id, displayName } })
      return
    }
    void sendRegisterWithToken(gen)
  }

  // Registers with a freshly minted signalling token. The fetch is async, so
  // the socket is re-checked before sending: if it closed, reconnected (new
  // generation), or was stopped while the token was in flight, the stale
  // registration is dropped rather than sent onto the wrong socket.
  async function sendRegisterWithToken(gen) {
    let token = ''
    try {
      token = await fetchToken()
    } catch {
      token = ''
    }
    if (stopped || gen !== generation || socket?.readyState !== SOCKET_OPEN) return
    token = String(token ?? '').trim()
    rawSend({
      type: 'register',
      payload: { userId: id, displayName, ...(token ? { token } : {}) },
    })
  }

  // Re-registers shortly before the server-issued token expires. Re-registering
  // mints a fresh token (the server replies with a new `token` message), so the
  // cycle self-perpetuates for as long as the socket is up. No-op without a
  // token source (anonymous development mode has no expiry to track).
  function scheduleTokenRefresh(expiresIn) {
    if (tokenTimer) {
      clearTimeout(tokenTimer)
      tokenTimer = null
    }
    if (!fetchToken) return
    const seconds = Number(expiresIn)
    if (!Number.isFinite(seconds) || seconds <= 0) return
    // Re-register at 80% of the token's lifetime, so the socket always presents
    // a live token instead of waiting until the last second to rotate it.
    const delayMs = Math.max(1, Math.floor(seconds * 0.8 * 1000))
    tokenTimer = setTimeout(() => {
      tokenTimer = null
      void sendRegisterWithToken(generation)
    }, delayMs)
    tokenTimer?.unref?.()
  }

  function onClose() {
    registered = false
    if (stopped) return
    setState('closed')
    scheduleReconnect()
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      connect()
    }, reconnectMs)
    reconnectTimer?.unref?.()
  }

  function connect() {
    if (stopped) return
    if (typeof WS !== 'function') {
      setState('unsupported')
      return
    }
    // A pending refresh belongs to the previous socket; the new one schedules
    // its own when the server replies with a fresh token.
    if (tokenTimer) {
      clearTimeout(tokenTimer)
      tokenTimer = null
    }
    setState('connecting')
    const gen = ++generation
    try {
      socket = new WS(endpoint)
    } catch (error) {
      handlers.onError?.({ code: 'socket_error', message: error?.message || 'Could not open the signalling socket' })
      scheduleReconnect()
      return
    }
    socket.onopen = () => onOpen(gen)
    socket.onmessage = onMessage
    socket.onclose = onClose
    socket.onerror = () => {
      handlers.onError?.({ code: 'socket_error', message: 'Signalling socket error' })
    }
  }

  function start() {
    if (!stopped) connect()
  }

  function stop() {
    stopped = true
    // Invalidate any in-flight token fetch so it cannot register after stop.
    generation += 1
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (tokenTimer) {
      clearTimeout(tokenTimer)
      tokenTimer = null
    }
    try { socket?.close() } catch { /* socket already gone */ }
    socket = null
    registered = false
    outbox.length = 0
    setState('idle')
  }

  // ---- Outbound call vocabulary (same shape CallContext already speaks) ----

  function invite(to, ring) {
    const kind = normalizeCallKind(ring?.kind)
    const callId = String(ring?.callId ?? '').trim()
    const topic = String(ring?.chatId ?? '').trim()
    return send('call:invite', {
      to,
      video: kind === CALL_KINDS.VIDEO,
      ...(callId ? { callId } : {}),
      ...(topic ? { topic } : {}),
    })
  }

  // Maps the inbox control events onto the server's call-state machine.
  function sendInbox(peerId, event, payload = {}) {
    const to = String(peerId ?? '').trim()
    if (!to) return Promise.resolve(false)
    switch (event) {
      case CALL_EVENTS.RING:
        return Promise.resolve(invite(to, payload))
      case CALL_EVENTS.READY:
        return Promise.resolve(send('call:accept', { callId: payload.callId }))
      case CALL_EVENTS.DECLINE:
        return Promise.resolve(send('call:decline', { callId: payload.callId }))
      case CALL_EVENTS.BUSY:
        return Promise.resolve(send('call:busy', { callId: payload.callId }))
      case CALL_EVENTS.HANGUP:
        return Promise.resolve(send('call:end', { callId: payload.callId }))
      default:
        return Promise.resolve(false)
    }
  }

  // Maps the per-call handshake events onto the server's sdp/ice/media relay.
  function sendCall(event, payload = {}) {
    switch (event) {
      case CALL_EVENTS.OFFER:
      case CALL_EVENTS.ANSWER:
        return Promise.resolve(send('sdp', {
          callId: payload.callId,
          sdp: payload.sdp,
          ...(payload.kind ? { kind: payload.kind } : {}),
        }))
      case CALL_EVENTS.ICE:
        return Promise.resolve(send('ice', { callId: payload.callId, candidate: payload.candidate }))
      case CALL_EVENTS.MEDIA:
        // Mute / camera state is relayed as a light-weight frame so a toggle is
        // never a renegotiation; the renegotiation itself still rides on OFFER.
        return Promise.resolve(send('media', {
          callId: payload.callId,
          ...(payload.kind ? { kind: payload.kind } : {}),
          ...(typeof payload.muted === 'boolean' ? { muted: payload.muted } : {}),
          ...(typeof payload.video === 'boolean' ? { video: payload.video } : {}),
        }))
      default:
        return Promise.resolve(false)
    }
  }

  return {
    start,
    stop,
    send,
    sendInbox,
    sendCall,
    listPresence: () => send('presence:list', {}),
    requestRoomToken: (room, group = false) => send('room:token', { room, group }),
    getState: () => state,
    isReady: () => registered,
  }
}

/**
 * Starts the signalling client when configured. Resolves to a `{ signaling,
 * stop }` handle, or null when `VITE_SIGNALING_URL` is unset (the default), so
 * the caller can fall back to the Supabase Realtime path.
 */
export async function startBackendSignaling(options = {}) {
  const signaling = createBackendSignaling(options)
  if (!signaling) return null
  signaling.start()
  return { signaling, stop: () => signaling.stop() }
}
