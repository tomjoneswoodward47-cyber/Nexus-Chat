// Centrifugo connection/subscription token minting.
//
// Centrifugo (Apache-2.0, self-hosted) authenticates a browser/WebView with a
// short-lived HS256 JWT. The same secret is configured on the server
// (`token_hmac_secret_key`); the app server mints tokens for signed-in users
// only. A connection token authorizes the socket; a subscription token
// authorizes one channel, so a client can only join its own inbox/presence
// channels and the per-call channels it is explicitly granted.
//
// Dependency free (node:crypto only) and pure, so it is unit-testable.

import { createHmac, timingSafeEqual } from 'node:crypto'

export const CENTRIFUGO_TOKEN_TTL_SECONDS = 3600
export const CENTRIFUGO_PRESENCE_PREFIX = 'nexus-presence:'
export const CENTRIFUGO_INBOX_PREFIX = 'nexus-call-inbox:'
export const CENTRIFUGO_CALL_PREFIX = 'nexus-call:'

function base64url(input) {
  return Buffer.from(input).toString('base64url')
}

// A minimal HS256 JWT. Centrifugo reads `sub` (the client id) and, for
// subscription tokens, `channel`.
export function signCentrifugoJwt(secret, claims) {
  if (!secret) throw new Error('CENTRIFUGO_TOKEN_HMAC_SECRET is required.')
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64url(JSON.stringify(claims))
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest()
  return `${header}.${payload}.${base64url(signature)}`
}

// Verification counterpart, used by tests and any server-side inspection.
export function verifyCentrifugoJwt(secret, token, { now = Date.now() } = {}) {
  const parts = String(token || '').split('.')
  if (parts.length !== 3) return null
  const [header, payload, signature] = parts
  const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest()
  const given = Buffer.from(signature, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  let claims
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (typeof claims.exp === 'number' && claims.exp * 1000 < now) return null
  return claims
}

// The channels a signed-in user may subscribe to: their presence channel and
// their call inbox. Per-call channels are granted on demand.
export function centrifugeChannels(userId) {
  const id = String(userId || '').trim()
  if (!id) return []
  return [`${CENTRIFUGO_PRESENCE_PREFIX}${id}`, `${CENTRIFUGO_INBOX_PREFIX}${id}`]
}

export function connectionToken({ secret, userId, ttlSeconds = CENTRIFUGO_TOKEN_TTL_SECONDS, now = Date.now() }) {
  const sub = String(userId || '').trim()
  if (!sub) throw new Error('userId is required.')
  const iat = Math.floor(now / 1000)
  return signCentrifugoJwt(secret, { sub, iat, exp: iat + ttlSeconds })
}

export function subscriptionToken({ secret, userId, channel, ttlSeconds = CENTRIFUGO_TOKEN_TTL_SECONDS, now = Date.now() }) {
  const sub = String(userId || '').trim()
  const chan = String(channel || '').trim()
  if (!sub) throw new Error('userId is required.')
  if (!chan) throw new Error('channel is required.')
  const iat = Math.floor(now / 1000)
  return signCentrifugoJwt(secret, { sub, channel: chan, iat, exp: iat + ttlSeconds })
}

// The payload the client fetches before connecting: a connection token plus a
// subscription token per channel it may join.
export function buildTokenResponse({ secret, userId, ttlSeconds = CENTRIFUGO_TOKEN_TTL_SECONDS, now = Date.now() }) {
  const channels = centrifugeChannels(userId)
  const subscriptions = {}
  for (const channel of channels) {
    subscriptions[channel] = subscriptionToken({ secret, userId, channel, ttlSeconds, now })
  }
  return { token: connectionToken({ secret, userId, ttlSeconds, now }), subscriptions }
}
