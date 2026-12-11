import test from 'node:test'
import assert from 'node:assert/strict'
import { applyTurnCredentials, buildIceServers } from '../src/lib/callIce.js'

test('STUN falls back to the public servers when no override is configured', () => {
  const { iceServers } = buildIceServers({})
  assert.equal(iceServers.length, 1)
  assert.ok(iceServers[0].urls.includes('stun:stun.l.google.com:19302'))
})

test('a comma-separated STUN override replaces the defaults', () => {
  const { iceServers } = buildIceServers({ VITE_STUN_URL: 'stun:a.example:3478, stun:b.example:3478 ,' })
  assert.deepEqual(iceServers[0].urls, ['stun:a.example:3478', 'stun:b.example:3478'])
})

test('TURN is only added when a relay URL is configured', () => {
  assert.equal(buildIceServers({ VITE_TURN_USERNAME: 'user', VITE_TURN_CREDENTIAL: 'secret' }).iceServers.length, 1)

  const { iceServers } = buildIceServers({
    VITE_TURN_URL: 'turn:relay.example:3478?transport=udp,turns:relay.example:5349',
    VITE_TURN_USERNAME: ' user ',
    VITE_TURN_CREDENTIAL: ' secret ',
  })
  assert.equal(iceServers.length, 2)
  assert.deepEqual(iceServers[1].urls, [
    'turn:relay.example:3478?transport=udp',
    'turns:relay.example:5349',
  ])
  assert.equal(iceServers[1].username, 'user')
  assert.equal(iceServers[1].credential, 'secret')
})

test('a credential-free TURN relay omits the auth fields', () => {
  const { iceServers } = buildIceServers({ VITE_TURN_URL: 'turn:open.example:3478' })
  assert.deepEqual(iceServers[1], { urls: ['turn:open.example:3478'] })
})

test('short-lived credentials replace the static TURN entry in place', () => {
  const target = buildIceServers({
    VITE_TURN_URL: 'turn:static.example:3478',
    VITE_TURN_USERNAME: 'static-user',
    VITE_TURN_CREDENTIAL: 'static-secret',
  })
  const before = target.iceServers

  const applied = applyTurnCredentials(
    {
      urls: ['turn:relay.example:3478?transport=udp', 'turns:relay.example:5349'],
      username: '1770000000:user-1',
      credential: 'base64-hmac',
    },
    target,
  )

  assert.equal(applied, true)
  // Same array identity: callTransport captured ICE_SERVERS by reference.
  assert.equal(target.iceServers, before)
  assert.equal(target.iceServers.length, 2)
  // The STUN entry is preserved and still comes first.
  assert.ok(target.iceServers[0].urls.includes('stun:stun.l.google.com:19302'))
  // The static TURN entry is gone, replaced by the issued credential.
  assert.deepEqual(target.iceServers[1], {
    urls: ['turn:relay.example:3478?transport=udp', 'turns:relay.example:5349'],
    username: '1770000000:user-1',
    credential: 'base64-hmac',
  })
})

test('a credential-free relay is preserved when short-lived credentials arrive', () => {
  const target = buildIceServers({ VITE_TURN_URL: 'turn:open.example:3478' })
  applyTurnCredentials({ urls: 'turn:relay.example:3478', username: 'u', credential: 'c' }, target)
  assert.equal(target.iceServers.length, 2)
  assert.ok(target.iceServers[0].urls[0].startsWith('stun:'))
  assert.equal(target.iceServers[1].urls[0], 'turn:relay.example:3478')
})

test('an incomplete credential set is rejected and leaves the target untouched', () => {
  const target = buildIceServers({ VITE_TURN_URL: 'turn:static.example:3478' })
  const before = JSON.stringify(target.iceServers)

  assert.equal(applyTurnCredentials(null, target), false)
  assert.equal(applyTurnCredentials({}, target), false)
  assert.equal(applyTurnCredentials({ urls: 'turn:relay.example:3478' }, target), false)
  assert.equal(applyTurnCredentials({ urls: 'turn:relay.example:3478', username: 'u' }, target), false)
  assert.equal(applyTurnCredentials({ username: 'u', credential: 'c' }, target), false)
  // A target with no iceServers array cannot be rewritten.
  assert.equal(applyTurnCredentials({ urls: 'turn:r:3478', username: 'u', credential: 'c' }, {}), false)

  assert.equal(JSON.stringify(target.iceServers), before)
})
