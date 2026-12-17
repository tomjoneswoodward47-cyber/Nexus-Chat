import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CALL_PUSH_ENDPOINT,
  CALL_SUBSCRIPTIONS_TABLE,
  NEXUS_PUSH_PLUGIN,
  dispatchCallNotification,
  getDeviceToken,
  isPushSupported,
  normalizeIncomingCall,
  registerDeviceToken,
  startCallPush,
  subscribeToPushEvents,
} from '../src/lib/callPush.js'

function installPlugin(plugin) {
  globalThis.Capacitor = { Plugins: { [NEXUS_PUSH_PLUGIN]: plugin } }
}

function removePlugin() {
  delete globalThis.Capacitor
}

function mockClient() {
  const upserts = []
  return {
    upserts,
    from(table) {
      return {
        async upsert(row, options) {
          upserts.push({ table, row, options })
          return { error: null }
        },
      }
    },
  }
}

test('push is inert on the web (no native bridge)', async () => {
  removePlugin()
  assert.equal(isPushSupported(), false)
  assert.equal(await getDeviceToken(), null)
})

test('normalizeIncomingCall keeps only well-formed call payloads', () => {
  assert.equal(normalizeIncomingCall(null), null)
  assert.equal(normalizeIncomingCall({ type: 'chat' }), null)
  assert.equal(normalizeIncomingCall({ type: 'call', callId: 'c1' }), null) // no caller

  const call = normalizeIncomingCall({ type: 'call', callId: 'c1', fromUserId: 'u1', fromName: 'Bo', kind: 'video' })
  assert.deepEqual(call, {
    callId: 'c1', chatId: '', fromUserId: 'u1', fromName: 'Bo', fromAvatar: null, kind: 'video',
    status: 'RINGING', seq: 0, expiresAt: null,
  })
  // An unknown or missing kind is a voice call.
  assert.equal(normalizeIncomingCall({ callId: 'c1', fromUserId: 'u1' }).kind, 'voice')
})

test('getDeviceToken reads the cached native token', async () => {
  installPlugin({ async getToken() { return { token: 'tok-1', platform: 'android' } } })
  try {
    assert.deepEqual(await getDeviceToken(), { token: 'tok-1', platform: 'android' })
  } finally {
    removePlugin()
  }
})

test('registerDeviceToken upserts the token scoped to the user', async () => {
  const client = mockClient()
  const ok = await registerDeviceToken({ client, userId: 'u1', token: 'tok-1', platform: 'ios' })
  assert.equal(ok, true)
  const [{ table, row, options }] = client.upserts
  assert.equal(table, CALL_SUBSCRIPTIONS_TABLE)
  assert.equal(row.user_id, 'u1')
  assert.equal(row.endpoint, 'tok-1')
  assert.equal(row.platform, 'ios')
  assert.equal(row.p256dh, null)
  assert.deepEqual(options, { onConflict: 'platform,endpoint' })
})

test('registerDeviceToken surfaces a persistence failure', async () => {
  const client = { from: () => ({ upsert: async () => ({ error: new Error('rls') }) }) }
  await assert.rejects(() => registerDeviceToken({ client, userId: 'u1', token: 't', platform: 'ios' }))
})

test('subscribeToPushEvents forwards token refreshes and incoming calls only', async () => {
  const listeners = {}
  installPlugin({
    async getToken() { return { token: 'tok', platform: 'android' } },
    async addListener(event, cb) {
      listeners[event] = cb
      return { remove() { delete listeners[event] } }
    },
  })
  const tokens = []
  const calls = []
  try {
    const stop = await subscribeToPushEvents({ onToken: (t) => tokens.push(t), onCall: (c) => calls.push(c) })

    listeners.pushToken({ token: 'refreshed', platform: 'android' })
    assert.deepEqual(tokens, [{ token: 'refreshed', platform: 'android' }])

    listeners.callNotification({ type: 'call', callId: 'c1', fromUserId: 'u1', kind: 'voice' })
    listeners.callNotification({ type: 'other', callId: 'x', fromUserId: 'y' }) // ignored
    assert.equal(calls.length, 1)
    assert.equal(calls[0].callId, 'c1')

    stop()
  } finally {
    removePlugin()
  }
})

test('startCallPush registers the device token and returns a stop function', async () => {
  const listeners = {}
  installPlugin({
    async requestPermissions() { return { granted: true } },
    async getToken() { return { token: 'boot-token', platform: 'android' } },
    async addListener(event, cb) { listeners[event] = cb; return { remove() {} } },
  })
  const client = mockClient()
  try {
    const stop = await startCallPush({ client, getUserId: () => 'u1' })
    assert.equal(typeof stop, 'function')
    assert.equal(client.upserts.length, 1)
    assert.equal(client.upserts[0].row.endpoint, 'boot-token')
  } finally {
    removePlugin()
  }
})

test('dispatchCallNotification posts the call to the server with the caller bearer token', async () => {
  let captured
  const result = await dispatchCallNotification({
    getAccessToken: async () => 'access-token',
    userId: 'peer-1',
    callId: 'c1',
    chatId: 'chat-1',
    kind: 'video',
    fromName: 'Ada',
    fromAvatar: 'a.png',
    fetchImpl: async (url, options) => {
      captured = { url, options }
      return { ok: true, status: 200, json: async () => ({ delivered: 2, queued: 0 }) }
    },
  })
  assert.equal(result.ok, true)
  assert.equal(result.delivered, 2)
  assert.equal(captured.url, CALL_PUSH_ENDPOINT)
  assert.equal(captured.options.headers.Authorization, 'Bearer access-token')
  const body = JSON.parse(captured.options.body)
  assert.equal(body.userId, 'peer-1')
  assert.equal(body.callId, 'c1')
})

test('dispatchCallNotification is best-effort: no token or a server error returns not-ok', async () => {
  assert.deepEqual(await dispatchCallNotification({ getAccessToken: async () => null, userId: 'u', callId: 'c' }), { ok: false })
  const failed = await dispatchCallNotification({
    getAccessToken: async () => 't', userId: 'u', callId: 'c',
    fetchImpl: async () => ({ ok: false, status: 503 }),
  })
  assert.equal(failed.ok, false)
  assert.equal(failed.status, 503)
})
