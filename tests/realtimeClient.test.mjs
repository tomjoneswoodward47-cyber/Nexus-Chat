import test from 'node:test'
import assert from 'node:assert/strict'
import {
  REALTIME_TOKEN_ENDPOINT,
  fetchRealtimeTokens,
  isRealtimeClientConfigured,
  resolveRealtimeUrl,
  routeInboxPublication,
  startRealtimeInbox,
} from '../src/lib/realtimeClient.js'

// ---- fake centrifuge-js transport -----------------------------------------

class FakeSubscription {
  constructor(channel) {
    this.channel = channel
    this.handlers = {}
    this.published = []
  }

  on(event, fn) { this.handlers[event] = fn; return this }

  subscribe() { this.subscribed = true; return this }

  async publish(payload) { this.published.push(payload); return {} }
}

class FakeCentrifuge {
  static last = null

  constructor(url, options) {
    this.url = url
    this.options = options
    this.events = {}
    this.subs = new Map()
    FakeCentrifuge.last = this
  }

  on(event, fn) { this.events[event] = fn; return this }

  newSubscription(channel) {
    const sub = new FakeSubscription(channel)
    this.subs.set(channel, sub)
    return sub
  }

  connect() { this.connected = true; return this.events.connected?.() }

  disconnect() { this.connected = false; return this.events.disconnected?.() }
}

const INBOX = 'nexus-call-inbox:u1'

// ---- VITE_REALTIME_URL resolution -----------------------------------------

test('only a well-formed ws(s) URL counts as configured', () => {
  assert.equal(resolveRealtimeUrl({ VITE_REALTIME_URL: 'wss://rt.example.com/connection/websocket' }), 'wss://rt.example.com/connection/websocket')
  assert.equal(resolveRealtimeUrl({ VITE_REALTIME_URL: 'ws://localhost:8000/connection/websocket' }), 'ws://localhost:8000/connection/websocket')
  assert.equal(resolveRealtimeUrl({ VITE_REALTIME_URL: '' }), '')
  assert.equal(resolveRealtimeUrl({}), '')
  assert.equal(resolveRealtimeUrl(undefined), '')
  // A malformed override falls back to "not configured" rather than breaking.
  assert.equal(resolveRealtimeUrl({ VITE_REALTIME_URL: 'https://rt.example.com' }), '')
  assert.equal(resolveRealtimeUrl({ VITE_REALTIME_URL: 'rt.example.com' }), '')
  assert.equal(isRealtimeClientConfigured({ VITE_REALTIME_URL: 'wss://rt.example.com/x' }), true)
  assert.equal(isRealtimeClientConfigured({}), false)
})

// ---- token endpoint --------------------------------------------------------

test('fetchRealtimeTokens posts the bearer token and returns the minted set', async () => {
  const calls = []
  const result = await fetchRealtimeTokens({
    getAccessToken: async () => 'supabase-access-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, json: async () => ({ token: 'conn', subscriptions: { [INBOX]: 'sub' } }) }
    },
  })
  assert.equal(calls[0].url, REALTIME_TOKEN_ENDPOINT)
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer supabase-access-token')
  assert.deepEqual(result, { token: 'conn', subscriptions: { [INBOX]: 'sub' } })
})

test('fetchRealtimeTokens degrades to empty on any failure, never throwing', async () => {
  const empty = { token: '', subscriptions: {} }
  assert.deepEqual(await fetchRealtimeTokens({}), empty)
  assert.deepEqual(await fetchRealtimeTokens({ getAccessToken: async () => '' }), empty)
  assert.deepEqual(
    await fetchRealtimeTokens({ getAccessToken: async () => { throw new Error('no session') } }),
    empty,
  )
  assert.deepEqual(
    await fetchRealtimeTokens({ getAccessToken: async () => 't', fetchImpl: async () => ({ ok: false, status: 503 }) }),
    empty,
  )
  assert.deepEqual(
    await fetchRealtimeTokens({ getAccessToken: async () => 't', fetchImpl: async () => { throw new Error('offline') } }),
    empty,
  )
})

// ---- inbox relay envelope --------------------------------------------------

test('routeInboxPublication accepts the { event, payload } envelope only', () => {
  assert.deepEqual(routeInboxPublication({ event: 'ring', payload: { callId: 'c1' } }), { event: 'ring', payload: { callId: 'c1' } })
  assert.deepEqual(routeInboxPublication({ event: 'ready' }), { event: 'ready', payload: {} })
  assert.equal(routeInboxPublication({ payload: { callId: 'c1' } }), null)
  assert.equal(routeInboxPublication({}), null)
  assert.equal(routeInboxPublication(null), null)
  assert.equal(routeInboxPublication('ring'), null)
})

// ---- start/stop wiring -----------------------------------------------------

test('startRealtimeInbox is inert when VITE_REALTIME_URL is unset', async () => {
  const handle = await startRealtimeInbox({ userId: 'u1', env: {}, getAccessToken: async () => 't' })
  assert.equal(handle, null)
})

test('startRealtimeInbox does not construct a socket when token minting is unavailable', async () => {
  let factoryCalls = 0
  const handle = await startRealtimeInbox({
    userId: 'u1',
    env: { VITE_REALTIME_URL: 'wss://rt.example.com/connection/websocket' },
    getAccessToken: async () => 'supabase-access-token',
    fetchImpl: async () => ({ ok: false, status: 503 }),
    centrifugeFactory: async () => {
      factoryCalls += 1
      return FakeCentrifuge
    },
  })
  assert.equal(handle, null)
  assert.equal(factoryCalls, 0)
})

test('startRealtimeInbox connects, joins the inbox, and routes events to handlers', async () => {
  const received = []
  const handle = await startRealtimeInbox({
    userId: 'u1',
    env: { VITE_REALTIME_URL: 'wss://rt.example.com/connection/websocket' },
    getAccessToken: async () => 'supabase-access-token',
    fetchImpl: async () => ({ ok: true, json: async () => ({ token: 'conn', subscriptions: { [INBOX]: 'sub' } }) }),
    centrifugeFactory: async () => FakeCentrifuge,
    handlers: { ring: (payload) => received.push({ event: 'ring', payload }) },
  })
  assert.ok(handle, 'a handle is returned when configured')

  const client = FakeCentrifuge.last
  assert.equal(client.url, 'wss://rt.example.com/connection/websocket')
  assert.equal(handle.signaling.getState(), 'connected')
  const sub = client.subs.get(INBOX)
  assert.ok(sub, 'the inbox channel is subscribed')
  assert.equal(sub.subscribed, true)

  // A relayed publication is routed to the matching handler.
  sub.handlers.publication({ data: { event: 'ring', payload: { callId: 'c1' } } })
  assert.deepEqual(received, [{ event: 'ring', payload: { callId: 'c1' } }])

  // An unknown or malformed event is ignored (no crash, no phantom ring).
  sub.handlers.publication({ data: { event: 'nope', payload: {} } })
  sub.handlers.publication({ data: { callId: 'c2' } })
  assert.equal(received.length, 1)

  handle.stop()
  assert.equal(handle.signaling.getState(), 'idle')
})
