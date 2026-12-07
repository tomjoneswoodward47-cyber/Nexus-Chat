import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CENTRIFUGO_CALL_PREFIX,
  CENTRIFUGO_INBOX_PREFIX,
  CENTRIFUGO_PRESENCE_PREFIX,
  buildTokenResponse,
  centrifugeChannels,
  connectionToken,
  signCentrifugoJwt,
  subscriptionToken,
  verifyCentrifugoJwt,
} from '../server/realtime/centrifugoToken.js'

const SECRET = 'test-hmac-secret'

test('a signed token verifies and carries its claims', () => {
  const token = signCentrifugoJwt(SECRET, { sub: 'user-1', exp: 4_000_000_000 })
  const claims = verifyCentrifugoJwt(SECRET, token, { now: 1_000 })
  assert.equal(claims.sub, 'user-1')
})

test('a tampered signature or the wrong secret is rejected', () => {
  const token = signCentrifugoJwt(SECRET, { sub: 'user-1' })
  const [header, payload] = token.split('.')
  const forged = `${header}.${payload}.AAAA`
  assert.equal(verifyCentrifugoJwt(SECRET, forged), null)
  assert.equal(verifyCentrifugoJwt('other-secret', token), null)
  assert.equal(verifyCentrifugoJwt(SECRET, 'not.a.jwt'), null)
})

test('an expired token is rejected', () => {
  const token = signCentrifugoJwt(SECRET, { sub: 'user-1', exp: 1 })
  assert.equal(verifyCentrifugoJwt(SECRET, token, { now: 10_000 }), null)
})

test('signing requires a secret', () => {
  assert.throws(() => signCentrifugoJwt('', { sub: 'x' }))
})

test('the connection token carries sub and a bounded expiry', () => {
  const token = connectionToken({ secret: SECRET, userId: 'user-9', ttlSeconds: 600, now: 1_000_000 })
  const claims = verifyCentrifugoJwt(SECRET, token, { now: 1_000_000 })
  assert.equal(claims.sub, 'user-9')
  // now is milliseconds; iat/exp are seconds.
  assert.equal(claims.iat, 1_000)
  assert.equal(claims.exp, 1_600)
})

test('a subscription token additionally carries the channel', () => {
  const channel = `${CENTRIFUGO_INBOX_PREFIX}user-9`
  const token = subscriptionToken({ secret: SECRET, userId: 'user-9', channel })
  const claims = verifyCentrifugoJwt(SECRET, token)
  assert.equal(claims.sub, 'user-9')
  assert.equal(claims.channel, channel)
})

test('a user is granted exactly their own presence and inbox channels', () => {
  assert.deepEqual(centrifugeChannels('user-9'), [
    `${CENTRIFUGO_PRESENCE_PREFIX}user-9`,
    `${CENTRIFUGO_INBOX_PREFIX}user-9`,
  ])
  assert.deepEqual(centrifugeChannels(''), [])
  // The per-call prefix is reserved for on-demand grants, not connection setup.
  assert.equal(centrifugeChannels('user-9').some((c) => c.startsWith(CENTRIFUGO_CALL_PREFIX)), false)
})

test('a token response bundles the connection token and one subscription token per channel', () => {
  const response = buildTokenResponse({ secret: SECRET, userId: 'user-9' })
  assert.equal(typeof response.token, 'string')
  const grantedChannels = Object.keys(response.subscriptions)
  assert.deepEqual(grantedChannels, [
    `${CENTRIFUGO_PRESENCE_PREFIX}user-9`,
    `${CENTRIFUGO_INBOX_PREFIX}user-9`,
  ])
  for (const [channel, token] of Object.entries(response.subscriptions)) {
    assert.equal(verifyCentrifugoJwt(SECRET, token).channel, channel)
  }
})
