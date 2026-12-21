import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SIGNALING_TOKEN_ENDPOINT,
  controlFromCallState,
  createBackendSignaling,
  fetchSignalingToken,
  isBackendSignalingConfigured,
  resolveSignalingUrl,
  ringPayloadFromCall,
  startBackendSignaling,
} from '../src/lib/backendSignaling.js'

// ---- fake WebSocket transport ---------------------------------------------

class FakeSocket {
  static last = null

  constructor(url) {
    this.url = url
    this.readyState = 0
    this.sent = []
    FakeSocket.last = this
  }

  open() { this.readyState = 1; this.onopen?.() }

  send(data) { this.sent.push(JSON.parse(data)) }

  close() { this.readyState = 3; this.onclose?.() }

  emit(message) { this.onmessage?.({ data: JSON.stringify(message) }) }
}

const URL = 'wss://signaling.example.com'

// ---- configuration ---------------------------------------------------------

test('only a well-formed ws(s) URL counts as configured', () => {
  assert.equal(resolveSignalingUrl({ VITE_SIGNALING_URL: 'wss://signaling.example.com' }), 'wss://signaling.example.com')
  assert.equal(resolveSignalingUrl({ VITE_SIGNALING_URL: 'ws://localhost:8787' }), 'ws://localhost:8787')
  assert.equal(resolveSignalingUrl({ VITE_SIGNALING_URL: '' }), '')
  assert.equal(resolveSignalingUrl({}), '')
  assert.equal(resolveSignalingUrl(undefined), '')
  // A malformed override falls back to "not configured" rather than breaking.
  assert.equal(resolveSignalingUrl({ VITE_SIGNALING_URL: 'https://signaling.example.com' }), '')
  assert.equal(resolveSignalingUrl({ VITE_SIGNALING_URL: 'signaling.example.com' }), '')
  assert.equal(isBackendSignalingConfigured({ VITE_SIGNALING_URL: 'wss://signaling.example.com' }), true)
  assert.equal(isBackendSignalingConfigured({}), false)
})

test('createBackendSignaling and startBackendSignaling are inert when unconfigured', async () => {
  assert.equal(createBackendSignaling({ url: '', userId: 'u1', WebSocketImpl: FakeSocket }), null)
  assert.equal(createBackendSignaling({ url: URL, userId: '' }), null)
  const handle = await startBackendSignaling({ url: '', userId: 'u1' })
  assert.equal(handle, null)
})

// ---- translation -----------------------------------------------------------

test('ringPayloadFromCall maps a backend call record to the inbox ring payload', () => {
  assert.deepEqual(ringPayloadFromCall({ id: 'c1', from: 'alice', video: false, topic: 'chat-9' }), {
    callId: 'c1',
    chatId: 'chat-9',
    fromUserId: 'alice',
    fromName: 'Nexus user',
    fromAvatar: null,
    kind: 'voice',
    // The versioned call protocol carries ring sequencing + expiry so a late or
    // duplicated invite can be ordered and time-boxed by the callee.
    seq: 1,
    expiresAt: null,
    status: 'RINGING',
  })
  assert.equal(ringPayloadFromCall({ id: 'c2', from: 'bob', video: true }).kind, 'video')
  // Missing identity is rejected so no phantom ring is raised.
  assert.equal(ringPayloadFromCall({ id: 'c3' }), null)
  assert.equal(ringPayloadFromCall(null), null)
})

test('controlFromCallState maps only the call-control states', () => {
  // The relayed control carries the same sequencing/expiry envelope as the ring,
  // so the callee can order and time-box the transition.
  const meta = { seq: 0, status: undefined, answeredBy: null, expiresAt: null }
  assert.deepEqual(controlFromCallState({ id: 'c1', state: 'accepted' }), { event: 'ready', payload: { callId: 'c1', ...meta } })
  assert.deepEqual(controlFromCallState({ id: 'c1', state: 'declined' }), { event: 'decline', payload: { callId: 'c1', ...meta } })
  assert.deepEqual(controlFromCallState({ id: 'c1', state: 'busy' }), { event: 'busy', payload: { callId: 'c1', ...meta } })
  assert.deepEqual(controlFromCallState({ id: 'c1', state: 'ended' }), { event: 'hangup', payload: { callId: 'c1', ...meta } })
  // `ringing` is relayed so the caller's UI can show the peer is ringing.
  assert.deepEqual(controlFromCallState({ id: 'c1', state: 'ringing' }), { event: 'ringing', payload: { callId: 'c1', ...meta } })
  // A state with no mapped event is a no-op, as is a missing call.
  assert.equal(controlFromCallState({ id: 'c1', state: 'progress' }), null)
  assert.equal(controlFromCallState(null), null)
})

// ---- lifecycle & routing ---------------------------------------------------

test('connects, registers, queues until ready, and relays the call control', async () => {
  const received = []
  const handle = await startBackendSignaling({
    url: URL,
    userId: 'u1',
    displayName: 'Alice',
    WebSocketImpl: FakeSocket,
    handlers: {
      ring: (payload) => received.push({ event: 'ring', payload }),
      ready: (payload) => received.push({ event: 'ready', payload }),
      offer: (payload) => received.push({ event: 'offer', payload }),
      ice: (payload) => received.push({ event: 'ice', payload }),
      media: (payload) => received.push({ event: 'media', payload }),
    },
  })
  assert.ok(handle, 'a handle is returned when configured')

  const socket = FakeSocket.last
  assert.equal(socket.url, URL)
  assert.equal(handle.signaling.getState(), 'connecting')

  // A ring emitted before the socket is registered is queued, not lost.
  const queued = handle.signaling.sendInbox('bob', 'ring', { callId: 'c1', kind: 'voice', chatId: 'chat-9' })
  assert.equal(await queued, false)

  socket.open()
  assert.deepEqual(socket.sent, [{ type: 'register', payload: { userId: 'u1', displayName: 'Alice' } }])

  socket.emit({ type: 'registered', payload: { userId: 'u1', displayName: 'Alice', onlineUsers: ['u1'] } })
  assert.equal(handle.signaling.isReady(), true)
  // The queued invite flushed, carrying the caller-owned call id and topic.
  assert.deepEqual(socket.sent[1], { type: 'call:invite', payload: { to: 'bob', video: false, callId: 'c1', topic: 'chat-9' } })

  // Inbound frames are translated into the shared call vocabulary.
  socket.emit({ type: 'call:incoming', payload: { call: { id: 'c1', from: 'bob', to: 'u1', video: false, state: 'ringing' } } })
  socket.emit({ type: 'call:state', payload: { call: { id: 'c1', from: 'bob', to: 'u1', video: false, state: 'accepted' } } })
  socket.emit({ type: 'sdp', payload: { callId: 'c1', from: 'bob', sdp: { type: 'offer', sdp: 'v=0' }, kind: 'video' } })
  socket.emit({ type: 'ice', payload: { callId: 'c1', from: 'bob', candidate: { candidate: 'cand' } } })
  socket.emit({ type: 'media', payload: { callId: 'c1', from: 'bob', kind: 'video', muted: true, video: true } })
  assert.deepEqual(received.map((entry) => entry.event), ['ring', 'ready', 'offer', 'ice', 'media'])
  assert.equal(received[0].payload.fromUserId, 'bob')
  assert.equal(received[2].payload.sdp.sdp, 'v=0')
  assert.equal(received[2].payload.kind, 'video')
  assert.equal(received[4].payload.muted, true)

  // A malformed frame is ignored rather than breaking the socket.
  socket.onmessage?.({ data: 'not json' })
  assert.equal(received.length, 5)

  handle.stop()
  assert.equal(handle.signaling.getState(), 'idle')
})

test('outbound handshake and control map onto the backend protocol', async () => {
  const handle = await startBackendSignaling({ url: URL, userId: 'u1', WebSocketImpl: FakeSocket })
  const socket = FakeSocket.last
  socket.open()
  socket.emit({ type: 'registered', payload: { userId: 'u1', onlineUsers: ['u1'] } })
  socket.sent.length = 0

  await handle.signaling.sendCall('offer', { callId: 'c1', sdp: { type: 'offer', sdp: 'v=0' }, kind: 'video' })
  await handle.signaling.sendCall('answer', { callId: 'c1', sdp: { type: 'answer', sdp: 'v=0' } })
  await handle.signaling.sendCall('ice', { callId: 'c1', candidate: { candidate: 'cand' } })
  // Media state rides on its own frame so a toggle is never a renegotiation.
  assert.equal(await handle.signaling.sendCall('media', { callId: 'c1', kind: 'video', muted: true, video: true }), true)
  await handle.signaling.sendInbox('bob', 'ready', { callId: 'c1' })
  await handle.signaling.sendInbox('bob', 'decline', { callId: 'c1' })
  await handle.signaling.sendInbox('bob', 'busy', { callId: 'c1' })
  await handle.signaling.sendInbox('bob', 'hangup', { callId: 'c1' })

  assert.deepEqual(socket.sent, [
    { type: 'sdp', payload: { callId: 'c1', sdp: { type: 'offer', sdp: 'v=0' }, kind: 'video' } },
    { type: 'sdp', payload: { callId: 'c1', sdp: { type: 'answer', sdp: 'v=0' } } },
    { type: 'ice', payload: { callId: 'c1', candidate: { candidate: 'cand' } } },
    { type: 'media', payload: { callId: 'c1', kind: 'video', muted: true, video: true } },
    { type: 'call:accept', payload: { callId: 'c1' } },
    { type: 'call:decline', payload: { callId: 'c1' } },
    { type: 'call:busy', payload: { callId: 'c1' } },
    { type: 'call:end', payload: { callId: 'c1' } },
  ])

  handle.stop()
})

// ---- authentication --------------------------------------------------------

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('fetchSignalingToken posts the bearer token and returns the minted token', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return { ok: true, json: async () => ({ token: 'tok-abc', expiresIn: 3600 }) }
  }
  const token = await fetchSignalingToken({ getAccessToken: async () => 'access-1', fetchImpl })
  assert.equal(token, 'tok-abc')
  assert.equal(calls[0].url, SIGNALING_TOKEN_ENDPOINT)
  assert.equal(calls[0].init.headers.Authorization, 'Bearer access-1')
  assert.equal(calls[0].init.method, 'POST')
})

test('fetchSignalingToken degrades to empty on any failure, never throwing', async () => {
  assert.equal(await fetchSignalingToken({ getAccessToken: async () => '' }), '')
  assert.equal(await fetchSignalingToken({ getAccessToken: async () => { throw new Error('no session') } }), '')
  assert.equal(await fetchSignalingToken({}), '')
  const notOk = async () => ({ ok: false, json: async () => ({}) })
  assert.equal(await fetchSignalingToken({ getAccessToken: async () => 'a', fetchImpl: notOk }), '')
  const throws = async () => { throw new Error('network') }
  assert.equal(await fetchSignalingToken({ getAccessToken: async () => 'a', fetchImpl: throws }), '')
})

test('registers with a minted signalling token when a token source is provided', async () => {
  const handle = await startBackendSignaling({
    url: URL,
    userId: 'u1',
    displayName: 'Alice',
    WebSocketImpl: FakeSocket,
    tokenFetcher: async () => 'tok-123',
  })
  const socket = FakeSocket.last
  socket.open()
  await tick()
  assert.deepEqual(socket.sent, [
    { type: 'register', payload: { userId: 'u1', displayName: 'Alice', token: 'tok-123' } },
  ])
  handle.stop()
})

test('an empty token falls back to an anonymous registration', async () => {
  const handle = await startBackendSignaling({
    url: URL,
    userId: 'u1',
    WebSocketImpl: FakeSocket,
    tokenFetcher: async () => '',
  })
  const socket = FakeSocket.last
  socket.open()
  await tick()
  assert.deepEqual(socket.sent, [{ type: 'register', payload: { userId: 'u1', displayName: null } }])
  handle.stop()
})

test('a rejected token re-mints and re-registers once, then stops retrying', async () => {
  let calls = 0
  const handle = await startBackendSignaling({
    url: URL,
    userId: 'u1',
    WebSocketImpl: FakeSocket,
    tokenFetcher: async () => { calls += 1; return `tok-${calls}` },
  })
  const socket = FakeSocket.last
  socket.open()
  await tick()
  assert.equal(socket.sent[0].payload.token, 'tok-1')
  socket.emit({ type: 'registered', payload: { userId: 'u1', onlineUsers: ['u1'] } })
  socket.sent.length = 0

  // The server rejects the token (expired/rotated): one re-mint + re-register.
  socket.emit({ type: 'error', payload: { code: 'unauthorized', message: 'expired' } })
  await tick()
  assert.deepEqual(socket.sent, [
    { type: 'register', payload: { userId: 'u1', displayName: null, token: 'tok-2' } },
  ])

  // A second rejection does not spin: no further registration is attempted.
  socket.sent.length = 0
  socket.emit({ type: 'error', payload: { code: 'unauthorized', message: 'expired' } })
  await tick()
  assert.equal(socket.sent.length, 0)
  handle.stop()
})

test('a server token schedules a proactive re-register before it expires', async () => {
  let calls = 0
  const handle = await startBackendSignaling({
    url: URL,
    userId: 'u1',
    WebSocketImpl: FakeSocket,
    tokenFetcher: async () => { calls += 1; return `tok-${calls}` },
  })
  const socket = FakeSocket.last
  socket.open()
  await tick()
  assert.equal(socket.sent[0].payload.token, 'tok-1')
  socket.emit({ type: 'registered', payload: { userId: 'u1', onlineUsers: ['u1'] } })
  socket.sent.length = 0

  // The server reports the token lifetime; the adapter re-registers at 80% of
  // it with a freshly minted token rather than waiting for expiry.
  socket.emit({ type: 'token', payload: { token: 'tok-1', userId: 'u1', expiresIn: 0.05 } })
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert.deepEqual(socket.sent, [
    { type: 'register', payload: { userId: 'u1', displayName: null, token: 'tok-2' } },
  ])
  handle.stop()
})

test('a server token never schedules a refresh without a token source', async () => {
  const handle = await startBackendSignaling({ url: URL, userId: 'u1', WebSocketImpl: FakeSocket })
  const socket = FakeSocket.last
  socket.open()
  socket.emit({ type: 'registered', payload: { userId: 'u1', onlineUsers: ['u1'] } })
  socket.sent.length = 0
  // Anonymous development mode: there is no token to rotate.
  socket.emit({ type: 'token', payload: { token: 'tok-1', userId: 'u1', expiresIn: 0.05 } })
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert.equal(socket.sent.length, 0)
  handle.stop()
})
