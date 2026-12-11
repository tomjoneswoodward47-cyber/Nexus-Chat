// Signalling JWTs. A client presents one of these to register, and the server
// mints a fresh one on every successful (anonymous) registration so a reconnecting
// client can re-authenticate as the same identity.

import jwt from 'jsonwebtoken'
import type { AppConfig } from '../config.js'

const ISSUER = 'nexus-call-signaling'

export interface SignalingClaims {
  sub: string
  kind: 'signaling'
  name?: string
}

export function issueSignalingToken(
  config: AppConfig,
  params: { userId: string; displayName?: string | null },
): string {
  const payload: Record<string, unknown> = { sub: params.userId, kind: 'signaling' }
  if (params.displayName) payload.name = params.displayName
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: config.jwtTtlSeconds,
    issuer: ISSUER,
  })
}

export function verifySignalingToken(config: AppConfig, token: string): SignalingClaims {
  const decoded = jwt.verify(token, config.jwtSecret, { issuer: ISSUER })
  if (typeof decoded === 'string') {
    throw new Error('Malformed signaling token')
  }
  const claims = decoded as jwt.JwtPayload & Partial<SignalingClaims>
  if (claims.kind !== 'signaling' || typeof claims.sub !== 'string' || claims.sub.length === 0) {
    throw new Error('Invalid signaling token claims')
  }
  const verified: SignalingClaims = { sub: claims.sub, kind: 'signaling' }
  if (typeof claims.name === 'string') verified.name = claims.name
  return verified
}
