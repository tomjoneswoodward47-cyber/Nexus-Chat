import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto'
import {
  apnsHost,
  apnsPayload,
  createApnsProviderJwt,
  derToJose,
  sendApnsPush,
} from '../server/push/apns.js'
import {
  createFcmAccessToken,
  fcmMessage,
  sendFcmPush,
} from '../server/push/fcm.js'
import {
  buildCallPush,
  createPushSenders,
  dispatchCallPush,
  pushSendersConfigured,
} from '../server/push/dispatch.js'

const ecKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const ecPrivatePem = ecKey.privateKey.export({ type: 'pkcs8', format: 'pem' })
const rsaKey = generateKeyPairSync('rsa', { modulusLength: 2048 })

const CALL = {
  callId: 'call-1',
  chatId: 'chat-1',
  fromUserId: 'caller-1',
  fromName: 'Ada',
  fromAvatar: 'https://cdn/avatar.png',
  kind: 'video',
}

// ---- APNs ------------------------------------------------------------------

test('derToJose converts a DER ECDSA signature to a fixed 64-byte R||S pair', () => {
  const der = cryptoSign('sha256', Buffer.from('signing-input'), ecPrivatePem)
  const jose = derToJose(der)
  assert.equal(jose.length, 64)
})

test('the APNs provider token is an ES256 JWT carrying the key id and team id', () => {
  const jwt = createApnsProviderJwt({ teamId: 'TEAM123', keyId: 'KEY456', privateKey: ecPrivatePem, now: 1_700_000_000_000 })
  const [header, payload, signature] = jwt.split('.')
  assert.equal(jwt.split('.').length, 3)
  assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'ES256')
  assert.equal(JSON.parse(Buffer.from(header, 'base64url')).kid, 'KEY456')
  assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, 'TEAM123')
  assert.equal(Buffer.from(signature, 'base64url').length, 64)
  assert.throws(() => createApnsProviderJwt({ teamId: 'T', keyId: 'K' }))
})

test('the APNs alert is time-sensitive, mutable (for the NSE) and marked as a call', () => {
  const payload = apnsPayload(CALL)
  assert.equal(payload.aps['mutable-content'], 1)
  assert.equal(payload.aps['interruption-level'], 'time-sensitive')
  assert.equal(payload.type, 'call')
  assert.equal(payload.callId, 'call-1')
  assert.equal(payload.fromUserId, 'caller-1')
  assert.equal(payload.kind, 'video')
})

test('sendApnsPush reports ok, provider errors and stale tokens via the transport', async () => {
  const ok = await sendApnsPush({
    deviceToken: 'abc',
    payload: apnsPayload(CALL),
    jwt: 'jwt',
    topic: 'com.nexus.chat.app',
    transport: async () => ({ status: 200, body: '' }),
  })
  assert.deepEqual({ ok: ok.ok, status: ok.status, providerId: ok.providerId }, { ok: true, status: 200, providerId: 'apns' })

  const bad = await sendApnsPush({
    deviceToken: 'abc', payload: {}, jwt: 'jwt', topic: 't',
    transport: async () => ({ status: 400, body: JSON.stringify({ reason: 'BadDeviceToken' }) }),
  })
  assert.equal(bad.ok, false)
  assert.equal(bad.error, 'BadDeviceToken')

  const gone = await sendApnsPush({
    deviceToken: 'abc', payload: {}, jwt: 'jwt', topic: 't',
    transport: async () => ({ status: 410, body: JSON.stringify({ reason: 'Unregistered' }) }),
  })
  assert.equal(gone.unregistered, true)
})

test('apnsHost switches to the sandbox host only for development', () => {
  assert.equal(apnsHost('production'), 'api.push.apple.com')
  assert.equal(apnsHost('sandbox'), 'api.sandbox.push.apple.com')
  assert.equal(apnsHost(undefined), 'api.push.apple.com')
})

// ---- FCM -------------------------------------------------------------------

test('the FCM message is a high-priority data message with string values', () => {
  const message = fcmMessage({ deviceToken: 'tok', data: buildCallPush(CALL) })
  assert.equal(message.message.token, 'tok')
  assert.equal(message.message.android.priority, 'high')
  assert.equal(message.message.data.callId, 'call-1')
  assert.equal(message.message.data.v, '1')
  assert.equal(typeof message.message.data.fromUserId, 'string')
})

test('createFcmAccessToken exchanges a service-account JWT for an access token', async () => {
  let captured
  const fetchImpl = async (url, options) => {
    captured = { url, options }
    return { ok: true, json: async () => ({ access_token: 'ya29.token', expires_in: 3599 }) }
  }
  const { accessToken, expiresIn } = await createFcmAccessToken({
    clientEmail: 'svc@proj.iam.gserviceaccount.com',
    privateKey: rsaKey.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    now: 1_700_000_000_000,
    fetchImpl,
  })
  assert.equal(accessToken, 'ya29.token')
  assert.equal(expiresIn, 3599)
  assert.match(captured.url, /oauth2\.googleapis\.com\/token$/)
  assert.match(captured.options.body, /grant_type=/)
})

test('createFcmAccessToken throws when Google rejects the assertion', async () => {
  const fetchImpl = async () => ({ ok: false, status: 400, text: async () => 'invalid_grant' })
  await assert.rejects(() => createFcmAccessToken({
    clientEmail: 'svc@proj.iam.gserviceaccount.com',
    privateKey: rsaKey.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    fetchImpl,
  }), /invalid_grant/)
})

test('sendFcmPush posts to the v1 endpoint and surfaces errors', async () => {
  let url
  const ok = await sendFcmPush({
    deviceToken: 'tok', data: buildCallPush(CALL), accessToken: 'a', projectId: 'proj',
    fetchImpl: async (u) => { url = u; return { ok: true, status: 200, text: async () => JSON.stringify({ name: 'projects/proj/messages/1' }) } },
  })
  assert.match(url, /\/v1\/projects\/proj\/messages:send$/)
  assert.equal(ok.ok, true)
  assert.equal(ok.providerId, 'projects/proj/messages/1')

  const bad = await sendFcmPush({
    deviceToken: 'tok', data: {}, accessToken: 'a', projectId: 'proj',
    fetchImpl: async () => ({ ok: false, status: 404, text: async () => JSON.stringify({ error: { message: 'Requested entity was not found.', status: 'NOT_FOUND' } }) }),
  })
  assert.equal(bad.ok, false)
  assert.equal(bad.unregistered, true)
  assert.equal(bad.error, 'Requested entity was not found.')
})

// ---- dispatch --------------------------------------------------------------

test('dispatchCallPush routes by platform, records every device and counts outcomes', async () => {
  const delivered = []
  const senders = {
    apns: async (sub) => ({ ok: true, status: 200, providerId: 'apns', unregistered: false }),
    fcm: async () => ({ ok: false, status: 500, providerId: null, unregistered: false, error: 'server-error' }),
  }
  const summary = await dispatchCallPush({
    call: CALL,
    subscriptions: [
      { platform: 'ios', endpoint: 'ios-tok' },
      { platform: 'android', endpoint: 'and-tok' },
      { platform: 'web', endpoint: 'web-tok' },
    ],
    senders,
    onResult: (entry) => delivered.push(entry),
  })
  assert.equal(summary.total, 3)
  assert.equal(summary.sent, 1)
  assert.equal(summary.failed, 1)
  assert.equal(summary.queued, 1)
  assert.equal(delivered.length, 3)
  assert.equal(delivered.find((e) => e.platform === 'ios').status, 'sent')
  assert.equal(delivered.find((e) => e.platform === 'android').status, 'failed')
  // Web has no sender wired in this test, so its delivery is queued, not lost.
  assert.equal(delivered.find((e) => e.platform === 'web').status, 'queued')
})

test('a sender that throws is recorded as a failure, never an uncaught rejection', async () => {
  const summary = await dispatchCallPush({
    call: CALL,
    subscriptions: [{ platform: 'android', endpoint: 'x' }],
    senders: { fcm: async () => { throw new Error('boom') } },
  })
  assert.equal(summary.failed, 1)
  assert.equal(summary.results[0].error, 'boom')
})

test('createPushSenders only wires providers whose credentials are present', () => {
  assert.equal(pushSendersConfigured(createPushSenders({ env: {} })), false)

  const apnsOnly = createPushSenders({
    env: {
      APNS_PRIVATE_KEY: String(ecPrivatePem),
      APNS_TEAM_ID: 'T',
      APNS_KEY_ID: 'K',
      APNS_TOPIC: 'com.nexus.chat.app',
    },
  })
  assert.equal(typeof apnsOnly.apns, 'function')
  assert.equal(apnsOnly.fcm, undefined)
  assert.equal(pushSendersConfigured(apnsOnly), true)

  const fcmOnly = createPushSenders({
    env: { FCM_PRIVATE_KEY: 'k', FCM_CLIENT_EMAIL: 'e', FCM_PROJECT_ID: 'p' },
  })
  assert.equal(typeof fcmOnly.fcm, 'function')
})
