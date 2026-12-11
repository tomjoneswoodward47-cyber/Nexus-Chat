import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SIGNALING_ISSUER,
  buildSignalingTokenResponse,
  signSignalingJwt,
  verifySignalingJwt,
} from '../server/signaling/signalingToken.js'

// Locks the signalling-token contract: the token minted by the app server must
// carry exactly the issuer/claims the backend (backend/src/auth/tokens.ts)
// verifies, so a token issued for one user can never register as another.

const SECRET = 'test-signaling-secret'

test('a signed token verifies and carries its claims', () => {
  const token = signSignalingJwt(SECRET, { sub: 'user-1', kind: 'signaling', iss: SIGNALING_ISSUER, exp: 4_000_000_000 })
  const claims = verifySignalingJwt(SECRET, token, { now: 1_000 })
  assert.equal(claims.sub, 'user-1')
  assert.equal(claims.kind, 'signaling')
  assert.equal(claims.iss, SIGNALING_ISSUER)
})

test('a tampered signature or the wrong secret is rejected', () => {
  const token = signSignalingJwt(SECRET, { sub: 'user-1', kind: 'signaling', iss: SIGNALING_ISSUER })
  const [header, payload] = token.split('.')
  assert.equal(verifySignalingJwt(SECRET, `${header}.${payload}.AAAA`), null)
  assert.equal(verifySignalingJwt('other-secret', token), null)
  assert.equal(verifySignalingJwt(SECRET, 'not.a.jwt'), null)
})

test('a token with the wrong issuer or kind is rejected', () => {
  const wrongIssuer = signSignalingJwt(SECRET, { sub: 'user-1', kind: 'signaling', iss: 'someone-else' })
  const wrongKind = signSignalingJwt(SECRET, { sub: 'user-1', kind: 'session', iss: SIGNALING_ISSUER })
  assert.equal(verifySignalingJwt(SECRET, wrongIssuer), null)
  assert.equal(verifySignalingJwt(SECRET, wrongKind), null)
})

test('an expired token is rejected', () => {
  const token = signSignalingJwt(SECRET, { sub: 'user-1', kind: 'signaling', iss: SIGNALING_ISSUER, exp: 1 })
  assert.equal(verifySignalingJwt(SECRET, token, { now: 10_000 }), null)
})

test('signing requires a secret', () => {
  assert.throws(() => signSignalingJwt('', { sub: 'x' }))
})

test('the token response is bound to the user id with a bounded expiry', () => {
  const response = buildSignalingTokenResponse({ secret: SECRET, userId: 'user-9', ttlSeconds: 600, now: 1_000_000 })
  assert.equal(response.expiresIn, 600)
  const claims = verifySignalingJwt(SECRET, response.token, { now: 1_000_000 })
  // now is milliseconds; iat/exp are seconds.
  assert.equal(claims.sub, 'user-9')
  assert.equal(claims.iss, SIGNALING_ISSUER)
  assert.equal(claims.kind, 'signaling')
  assert.equal(claims.iat, 1_000)
  assert.equal(claims.exp, 1_600)
})

test('a token response accepts a Supabase session instead of an explicit id', () => {
  const response = buildSignalingTokenResponse({ secret: SECRET, session: { user: { id: 'user-7' } } })
  assert.equal(verifySignalingJwt(SECRET, response.token).sub, 'user-7')
})

test('the token response requires a user id', () => {
  assert.throws(() => buildSignalingTokenResponse({ secret: SECRET }))
  assert.throws(() => buildSignalingTokenResponse({ secret: SECRET, userId: '  ' }))
})
