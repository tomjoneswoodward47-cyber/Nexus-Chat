// Signalling JWT minting for the self-hosted Node/TypeScript backend.
//
// The backend (backend/) requires a signed token to register when
// ALLOW_ANONYMOUS=false. That token is an HS256 JWT minted here with the shared
// JWT_SECRET; the backend verifies the signature, the `nexus-call-signaling`
// issuer and the `sub`/`kind` claims before accepting a registration
// (backend/src/auth/tokens.ts). This module is the byte-compatible mint
// counterpart, so a token issued here verifies there.
//
// Dependency free (node:crypto only) and pure, mirroring centrifugoToken.js, so
// it is unit-testable without a running backend.

import { createHmac, timingSafeEqual } from 'node:crypto'

export const SIGNALING_ISSUER = 'nexus-call-signaling'
export const SIGNALING_TOKEN_TTL_SECONDS = 3600

function base64url(input) {
  return Buffer.from(input).toString('base64url')
}

// A minimal HS256 JWT, signed exactly as backend/src/auth/tokens.ts expects.
export function signSignalingJwt(secret, claims) {
  if (!secret) throw new Error('JWT_SECRET is required.')
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64url(JSON.stringify(claims))
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest()
  return `${header}.${payload}.${base64url(signature)}`
}

// Verification counterpart, used by tests and any server-side inspection.
export function verifySignalingJwt(secret, token, { now = Date.now() } = {}) {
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
  if (claims.iss !== SIGNALING_ISSUER) return null
  if (claims.kind !== 'signaling') return null
  if (typeof claims.sub !== 'string' || !claims.sub) return null
  if (typeof claims.exp === 'number' && claims.exp * 1000 < now) return null
  return claims
}

// The payload the client fetches before registering: a short-lived signalling
// token bound to the signed-in user. A `session` object (a Supabase session)
// may be passed as an alternative to an explicit userId.
export function buildSignalingTokenResponse({
  secret,
  userId,
  session,
  displayName = null,
  ttlSeconds = SIGNALING_TOKEN_TTL_SECONDS,
  now = Date.now(),
}) {
  const sub = String(userId ?? session?.user?.id ?? '').trim()
  if (!sub) throw new Error('userId is required.')
  const iat = Math.floor(now / 1000)
  const claims = { sub, kind: 'signaling', iss: SIGNALING_ISSUER, iat, exp: iat + ttlSeconds }
  if (displayName) claims.name = String(displayName)
  return { token: signSignalingJwt(secret, claims), expiresIn: ttlSeconds }
}
