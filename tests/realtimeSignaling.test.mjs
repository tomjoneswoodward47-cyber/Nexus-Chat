import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SIGNAL_DELIVERY_EVENT,
  createDeliveryQueue,
  createRealtimeSignaling,
  isRealtimeConfigured,
} from '../src/lib/realtimeSignaling.js'

// ---- fake centrifuge-js transport -----------------------------------------

class FakeSubscription {
  constructor(channel) {
    this.channel = channel
    this.handlers = {}
    this.published = []
    this.fail = false
  }

  on(event, fn) { this.handlers[event] = fn; return this }

  subscribe() { this.subscribed = true; return this }

  async publish(payload) {
    if (this.fail) throw new Error('socket down')
    this.published.push(payload)
    return {}
  }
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

function fakeFetchTokens() {
  return async ({ channel } = {}) => ({
    token: 'connection-token',
    subscriptions: channel ? { [channel]: `sub-${channel}` } : { [INBOX]: 'sub-inbox' },
  })
}

// ---- configuration guard ---------------------------------------------------

test('the realtime client is only "configured" when VITE_REALTIME_URL is set', () => {
  assert.equal(isRealtimeConfigured({ VITE_REALTIME_URL: 'wss://rt.example.com/connection/websocket' }), true)
  assert.equal(isRealtimeConfigured({}), false)
  assert.equal(isRealtimeConfigured(undefined), false)
})

// ---- delivery queue --------------------------------------------------------

test('the delivery queue preserves order and reports sent counts', async () => {
  const queue = createDeliveryQueue()
  queue.enqueue({ channel: 'a', payload: 1 })
  queue.enqueue({ channel: 'a', payload: 2 })
  const seen = []
  const result = await queue.flush(async (entry) => { seen.push(entry.payload); return true })
  assert.deepEqual(seen, [1, 2])
  assert.equal(result.delivered, 2)
  assert.equal(queue.size(), 0)
  assert.deepEqual(queue.stats(), { queued: 0, sent: 2, failed: 0, dropped: 0 })
})

test('a failed send stops the drain so ordering holds for the retry', async () => {
  const queue = createDeliveryQueue()
  queue.enqueue({ payload: 1 })
  queue.enqueue({ payload: 2 })
  queue.enqueue({ payload: 3 })
  const seen = []
  const first = await queue.flush(async (entry) => {
    if (entry.payload === 2) return false
    seen.push(entry.payload)
    return true
  })
  assert.deepEqual(seen, [1])
  assert.equal(first.delivered, 1)
  assert.equal(queue.size(), 2)
  const second = await queue.flush(async (entry) => { seen.push(entry.payload); return true })
  assert.deepEqual(seen, [1, 2, 3])
  assert.equal(second.delivered, 2)
})

test('the queue is bounded and drops the oldest entry when full', () => {
  const queue = createDeliveryQueue({ limit: 2 })
  queue.enqueue({ payload: 1 })
  queue.enqueue({ payload: 2 })
  queue.enqueue({ payload: 3 })
  assert.equal(queue.size(), 2)
  assert.equal(queue.stats().dropped, 1)
})

// ---- client wiring ---------------------------------------------------------

test('start/subscribe/publish delivers over the fake transport, queuing on failure', async () => {
  const signaling = createRealtimeSignaling({
    url: 'wss://rt.example.com/connection/websocket',
    fetchTokens: fakeFetchTokens(),
    centrifugeFactory: async () => FakeCentrifuge,
  })

  await signaling.start()
  assert.equal(signaling.getState(), 'connected')
  assert.equal(signaling.isConnected(), true)

  const received = []
  signaling.subscribe(INBOX, (data) => received.push(data))
  const sub = FakeCentrifuge.last.subs.get(INBOX)
  assert.ok(sub, 'a subscription was created for the inbox')
  assert.equal(sub.subscribed, true)

  const first = await signaling.publish(INBOX, { type: 'ring', callId: 'c1' })
  assert.equal(first.delivered, true)
  assert.deepEqual(sub.published.at(-1), { type: 'ring', callId: 'c1' })

  // A publication arriving from the server is routed to the handler.
  sub.handlers.publication({ data: { type: 'ready', callId: 'c1' } })
  assert.deepEqual(received.at(-1), { type: 'ready', callId: 'c1' })

  // Transport down -> the message is queued, then flushed on reconnect.
  sub.fail = true
  const queued = await signaling.publish(INBOX, { type: 'hangup', callId: 'c1' })
  assert.equal(queued.delivered, false)
  assert.equal(queued.queued, true)
  assert.equal(signaling.queue.size(), 1)

  sub.fail = false
  await FakeCentrifuge.last.events.connected()
  assert.equal(signaling.queue.size(), 0)
  assert.deepEqual(sub.published.at(-1), { type: 'hangup', callId: 'c1' })

  signaling.stop()
  assert.equal(signaling.getState(), 'idle')
})

test('the delivery event name is stable', () => {
  assert.equal(SIGNAL_DELIVERY_EVENT, 'nexus:signal-delivery')
})
