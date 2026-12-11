// Time-limited TURN credentials for coturn's `use-auth-secret` scheme.
//
// The username carries the expiry and the user id, and the credential is
// base64(HMAC-SHA1(secret, username)). coturn recomputes the same HMAC from its
// own static secret and refuses the credential once the embedded timestamp has
// passed — so the relay secret never leaves the server, and a leaked credential
// is only useful until it expires.

import { createHmac } from 'node:crypto'
import type { AppConfig } from './config.js'

export interface TurnCredentials {
  urls: string[]
  username: string
  credential: string
  ttl: number
}

function turnUrls(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => /^turns?:/i.test(entry))
}

// Returns null when no TURN secret is configured, so the caller can signal
// `turn_unavailable` and the client keeps its (STUN-only) fallback.
export function createTurnCredentials(
  config: AppConfig,
  userId: string,
  nowMs: number = Date.now(),
): TurnCredentials | null {
  const secret = config.turn.staticAuthSecret
  if (!secret) return null
  const urls = turnUrls(config.turn.url)
  if (!urls.length) return null
  const ttl = config.turn.ttlSeconds
  const expiresAt = Math.floor(nowMs / 1000) + ttl
  const username = `${expiresAt}:${userId}`
  const credential = createHmac('sha1', secret).update(username).digest('base64')
  return { urls, username, credential, ttl }
}
