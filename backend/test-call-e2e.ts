// Two-peer call end-to-end test for the whole signalling stack.
//
// Unlike test-signaling.ts (which drives the *server* with raw WebSocket
// frames), this boots the real server and then drives it through the real
// *client* adapter (`src/lib/backendSignaling.js`) that the app ships — two
// peers, caller and callee. That makes it an integration test of the
// client-adapter <-> server wire contract: a field the adapter sends but the
// server does not expect (or vice versa) fails here even though the raw-frame
// test would still pass, and the adapter's translation of the server frames
// back into the app's call vocabulary (ring/ready/hangup/offer/answer/ice/media)
// is exercised against a live server rather than a fake socket.
//
// The full lifecycle is covered: register -> presence -> invite -> incoming ->
// accept -> offer/answer -> ICE -> media -> short-lived TURN credentials ->
// hangup. Exits 0 on success and 1 with a diagnostic on the first failed
// assertion. Run with: npm run e2e:call (tsx test-call-e2e.ts).
//
// It is deliberately not part of the `tsconfig.typecheck.json` project: it
// imports the app's client adapter from outside the backend rootDir.

import assert from 'node:assert/strict'
import { WebSocket as WsWebSocket } from 'ws'

// Deterministic environment: an ephemeral port, a silent logger, an in-process
// store (REDIS_URL unset) and a TURN secret so credential minting is covered.
// These must be set before config loads, which is why config/server/adapter are
// imported dynamically below.
process.env.NODE_ENV = 'test'
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? 'silent'
process.env.PORT = '0'
process.env.ALLOW_ANONYMOUS = 'true'
process.env.RING_TIMEOUT_SECONDS = '1'
process.env.TURN_URL = 'turn:127.0.0.1:3478,turns:127.0.0.1:5349'
process.env.TURN_STATIC_AUTH_SECRET = 'e2e-static-auth-secret'
delete process.env.REDIS_URL

interface Event {
  name: string
  payload: any
}

interface Waiter {
  predicate: (event: Event) => boolean
  resolve: (event: Event) => void
  timer: NodeJS.Timeout
}

// A peer's inbound recorder: every adapter handler funnels into `record`, and
// `waitFor` resolves the first matching event (consuming it) or rejects on
// timeout. Mirrors the waiter used by test-signaling.ts so the two suites read
// the same way.
function makePeer(name: string) {
  const events: Event[] = []
  const waiters: Waiter[] = []

  const record = (event: Event): void => {
    const index = waiters.findIndex((waiter) => waiter.predicate(event))
    if (index !== -1) {
      const waiter = waiters.splice(index, 1)[0]
      clearTimeout(waiter.timer)
      waiter.resolve(event)
      return
    }
    events.push(event)
  }

  const waitFor = (
    label: string,
    predicate: (event: Event) => boolean,
    timeoutMs = 5_000,
  ): Promise<Event> => {
    const index = events.findIndex(predicate)
    if (index !== -1) return Promise.resolve(events.splice(index, 1)[0])
    return new Promise<Event>((resolve, reject) => {
      const timer = setTimeout(() => {
        const at = waiters.findIndex((waiter) => waiter.timer === timer)
        if (at !== -1) waiters.splice(at, 1)
        reject(new Error(`${name}: timed out waiting for ${label}`))
      }, timeoutMs)
      waiters.push({ predicate, resolve, timer })
    })
  }

  const has = (eventName: string): boolean => events.some((event) => event.name === eventName)

  return { name, record, waitFor, has }
}

const { config } = await import('./src/config.js')
const { createSignalingServer } = await import('./src/server.js')
const { createBackendSignaling } = await import('../src/lib/backendSignaling.js')
const { CALL_EVENTS, CALL_KINDS } = await import('../src/lib/callSignaling.js')

async function run(): Promise<void> {
  const server = createSignalingServer(config)
  const port = await server.listen()
  const url = `ws://127.0.0.1:${port}`

  const caller = makePeer('caller')
  const callee = makePeer('callee')

  // Every inbound adapter handler records a normalised event, so the assertions
  // below read the app's own call vocabulary rather than raw server frames.
  const handlers = (peer: ReturnType<typeof makePeer>) => ({
    onRegistered: (payload: any) => peer.record({ name: 'registered', payload }),
    onPresence: (users: any) => peer.record({ name: 'presence', payload: users }),
    onToken: (payload: any) => peer.record({ name: 'token', payload }),
    onTurnCredentials: (payload: any) => peer.record({ name: 'turn', payload }),
    onError: (payload: any) => peer.record({ name: 'error', payload }),
    [CALL_EVENTS.RING]: (payload: any) => peer.record({ name: 'ring', payload }),
    [CALL_EVENTS.READY]: (payload: any) => peer.record({ name: 'ready', payload }),
    [CALL_EVENTS.DECLINE]: (payload: any) => peer.record({ name: 'decline', payload }),
    [CALL_EVENTS.BUSY]: (payload: any) => peer.record({ name: 'busy', payload }),
    [CALL_EVENTS.HANGUP]: (payload: any) => peer.record({ name: 'hangup', payload }),
    [CALL_EVENTS.OFFER]: (payload: any) => peer.record({ name: 'offer', payload }),
    [CALL_EVENTS.ANSWER]: (payload: any) => peer.record({ name: 'answer', payload }),
    [CALL_EVENTS.ICE]: (payload: any) => peer.record({ name: 'ice', payload }),
    [CALL_EVENTS.MEDIA]: (payload: any) => peer.record({ name: 'media', payload }),
  })

  const callerSignaling = createBackendSignaling({
    url,
    userId: 'alice',
    displayName: 'Alice',
    requestTurn: true,
    WebSocketImpl: WsWebSocket,
    handlers: handlers(caller),
  })
  const calleeSignaling = createBackendSignaling({
    url,
    userId: 'bob',
    displayName: 'Bob',
    requestTurn: true,
    WebSocketImpl: WsWebSocket,
    handlers: handlers(callee),
  })
  assert.ok(callerSignaling && calleeSignaling, 'both adapters configure from a ws:// URL')

  try {
    callerSignaling!.start()
    calleeSignaling!.start()

    await caller.waitFor('caller registered', (event) => event.name === 'registered')
    await callee.waitFor('callee registered', (event) => event.name === 'registered')
    assert.equal(callerSignaling!.isReady(), true, 'caller adapter reports ready')
    assert.equal(calleeSignaling!.isReady(), true, 'callee adapter reports ready')

    // The caller learns the callee came online through a presence broadcast.
    const presence = await caller.waitFor(
      'caller presence update',
      (event) => event.name === 'presence' && event.payload.includes('bob'),
    )
    assert.deepEqual(presence.payload.slice().sort(), ['alice', 'bob'])

    // Short-lived TURN credentials are minted on register (coturn use-auth-secret).
    const turn = await caller.waitFor('caller turn credentials', (event) => event.name === 'turn')
    assert.ok(Array.isArray(turn.payload.urls) && turn.payload.urls.length >= 1, 'TURN urls present')
    assert.ok(turn.payload.urls.every((entry: string) => /^turns?:/i.test(entry)), 'TURN urls are turn:/turns:')
    assert.ok(String(turn.payload.username).includes(':'), 'TURN username carries the expiry')
    assert.ok(String(turn.payload.credential).length > 0, 'TURN credential present')
    assert.ok(Number(turn.payload.ttl) > 0, 'TURN credential has a lifetime')

    // --- 1:1 call setup, driven through the adapter's inbox vocabulary ---
    const callId = 'e2e-call-1'
    const invited = await callerSignaling!.sendInbox('bob', CALL_EVENTS.RING, {
      callId,
      kind: CALL_KINDS.VIDEO,
      chatId: 'alice-bob',
    })
    assert.equal(invited, true, 'caller invite was written to the socket')

    const incoming = await callee.waitFor('callee incoming ring', (event) => event.name === 'ring')
    assert.equal(incoming.payload.callId, callId)
    assert.equal(incoming.payload.kind, CALL_KINDS.VIDEO)
    assert.equal(incoming.payload.chatId, 'alice-bob')

    // --- callee accepts ---
    await calleeSignaling!.sendInbox('alice', CALL_EVENTS.READY, { callId })
    const accepted = await caller.waitFor('caller ready', (event) => event.name === 'ready')
    assert.equal(accepted.payload.callId, callId)

    // --- SDP offer / answer relay (kind rides along) ---
    await callerSignaling!.sendCall(CALL_EVENTS.OFFER, {
      callId,
      kind: CALL_KINDS.VIDEO,
      sdp: { type: 'offer', sdp: 'v=0\r\no=- e2e offer' },
    })
    const offer = await callee.waitFor('callee offer', (event) => event.name === 'offer')
    assert.equal(offer.payload.callId, callId)
    assert.equal(offer.payload.sdp.type, 'offer')
    assert.equal(offer.payload.kind, CALL_KINDS.VIDEO)

    await calleeSignaling!.sendCall(CALL_EVENTS.ANSWER, {
      callId,
      kind: CALL_KINDS.VIDEO,
      sdp: { type: 'answer', sdp: 'v=0\r\no=- e2e answer' },
    })
    const answer = await caller.waitFor('caller answer', (event) => event.name === 'answer')
    assert.equal(answer.payload.callId, callId)
    assert.equal(answer.payload.sdp.type, 'answer')
    assert.equal(answer.payload.kind, CALL_KINDS.VIDEO)

    // --- ICE trickle ---
    await callerSignaling!.sendCall(CALL_EVENTS.ICE, {
      callId,
      candidate: { candidate: 'candidate:1 1 udp 2113937151 127.0.0.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    })
    const ice = await callee.waitFor('callee ice', (event) => event.name === 'ice')
    assert.equal(ice.payload.callId, callId)
    assert.ok(String(ice.payload.candidate.candidate).startsWith('candidate:1'))

    // --- media (mute / camera) is relayed without a renegotiation ---
    await callerSignaling!.sendCall(CALL_EVENTS.MEDIA, {
      callId,
      kind: CALL_KINDS.VIDEO,
      muted: true,
      video: true,
    })
    const media = await callee.waitFor('callee media', (event) => event.name === 'media')
    assert.equal(media.payload.callId, callId)
    assert.equal(media.payload.muted, true)
    assert.equal(media.payload.video, true)
    assert.equal(media.payload.kind, CALL_KINDS.VIDEO)

    // --- hang up: either peer may end, both observe it ---
    await callerSignaling!.sendInbox('bob', CALL_EVENTS.HANGUP, { callId })
    const callerHangup = await caller.waitFor('caller hangup', (event) => event.name === 'hangup')
    assert.equal(callerHangup.payload.callId, callId)
    const calleeHangup = await callee.waitFor('callee hangup', (event) => event.name === 'hangup')
    assert.equal(calleeHangup.payload.callId, callId)

    // Neither adapter surfaced an error at any point in the lifecycle.
    assert.equal(caller.has('error'), false, `caller adapter error: ${JSON.stringify(caller.has('error'))}`)
    assert.equal(callee.has('error'), false, `callee adapter error: ${JSON.stringify(callee.has('error'))}`)

    console.log(`two-peer call E2E passed on port ${port}`)
  } finally {
    callerSignaling!.stop()
    calleeSignaling!.stop()
    await server.close()
  }
}

run().catch((error: unknown) => {
  console.error(`two-peer call E2E failed: ${(error as Error).message}`)
  process.exitCode = 1
})
