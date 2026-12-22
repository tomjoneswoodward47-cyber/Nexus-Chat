// End-to-end smoke test for the signalling server. Boots the real server on an
// ephemeral port, then drives two clients (caller + callee) through the whole
// call lifecycle: welcome -> register -> presence -> call:invite ->
// call:incoming -> call:accept -> SDP offer/answer -> ICE trickle -> LiveKit
// room token -> call:end, plus the rejection paths (forged token, malformed
// frame). Exits 0 on success and 1 with a diagnostic on the first failed
// assertion. Run with: npm run test:signaling (tsx test-signaling.ts).

import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import type { ServerMessage } from './src/types.js'

// Deterministic test environment: an ephemeral port, a silent logger and an
// in-process store (REDIS_URL unset). These must be set before config loads,
// which is why config/server are imported dynamically below.
process.env.NODE_ENV = 'test'
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? 'silent'
process.env.PORT = '0'
process.env.ALLOW_ANONYMOUS = 'true'
// Short enough to observe the server-side ring backstop within the default
// waiter timeout, long enough that every call answered in this script wins the
// race against it.
process.env.RING_TIMEOUT_SECONDS = '1'
delete process.env.REDIS_URL

interface Waiter {
  predicate: (message: ServerMessage) => boolean
  resolve: (message: ServerMessage) => void
  timer: NodeJS.Timeout
}

class TestClient {
  private readonly pending: ServerMessage[] = []
  private readonly waiters: Waiter[] = []
  private socket!: WebSocket

  constructor(private readonly name: string) {}

  async connect(url: string): Promise<void> {
    this.socket = new WebSocket(url)
    this.socket.on('message', (data) => this.onMessage(data.toString()))
    await new Promise<void>((resolve, reject) => {
      this.socket.once('open', () => resolve())
      this.socket.once('error', (error: Error) => reject(error))
    })
  }

  send(message: unknown): void {
    this.socket.send(JSON.stringify(message))
  }

  // Resolves with the first message of `type` (optionally matching `predicate`),
  // consuming it from the inbox so a later identical message is the next one.
  waitFor<T extends ServerMessage['type']>(
    type: T,
    label: string,
    predicate?: (message: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 4_000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const matches = (message: ServerMessage): boolean =>
      message.type === type
      && (predicate ? predicate(message as Extract<ServerMessage, { type: T }>) : true)

    const index = this.pending.findIndex(matches)
    if (index !== -1) {
      return Promise.resolve(this.pending.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>)
    }

    return new Promise<Extract<ServerMessage, { type: T }>>((resolve, reject) => {
      const timer = setTimeout(() => {
        const at = this.waiters.findIndex((waiter) => waiter.timer === timer)
        if (at !== -1) this.waiters.splice(at, 1)
        reject(new Error(`${this.name}: timed out waiting for ${label}`))
      }, timeoutMs)
      this.waiters.push({
        predicate: matches,
        resolve: (message) => resolve(message as Extract<ServerMessage, { type: T }>),
        timer,
      })
    })
  }

  close(): void {
    this.socket?.close()
  }

  private onMessage(raw: string): void {
    const message = JSON.parse(raw) as ServerMessage
    const waiterIndex = this.waiters.findIndex((waiter) => waiter.predicate(message))
    if (waiterIndex !== -1) {
      const waiter = this.waiters.splice(waiterIndex, 1)[0]
      clearTimeout(waiter.timer)
      waiter.resolve(message)
      return
    }
    this.pending.push(message)
  }
}

const { config } = await import('./src/config.js')
const { createSignalingServer } = await import('./src/server.js')

async function run(): Promise<void> {
  const server = createSignalingServer(config)
  const port = await server.listen()
  const url = `ws://127.0.0.1:${port}`

  const caller = new TestClient('caller')
  const callee = new TestClient('callee')
  const rogue = new TestClient('rogue')

  try {
    await caller.connect(url)
    await callee.connect(url)
    await rogue.connect(url)

    await caller.waitFor('welcome', 'caller welcome')
    await callee.waitFor('welcome', 'callee welcome')

    // --- registration ---
    caller.send({ type: 'register', payload: { userId: 'alice', displayName: 'Alice' } })
    const callerToken = await caller.waitFor('token', 'caller token')
    assert.equal(callerToken.payload.userId, 'alice')
    await caller.waitFor('registered', 'caller registered')

    callee.send({ type: 'register', payload: { userId: 'bob', displayName: 'Bob' } })
    await callee.waitFor('token', 'callee token')
    const calleeRegistered = await callee.waitFor('registered', 'callee registered')
    assert.equal(calleeRegistered.payload.userId, 'bob')
    assert.ok(calleeRegistered.payload.onlineUsers.includes('alice'), 'callee should see the caller online')

    // The caller receives a presence broadcast once the callee registers.
    const presence = await caller.waitFor(
      'presence',
      'caller presence update',
      (message) => message.payload.onlineUsers.includes('bob'),
    )
    assert.deepEqual(presence.payload.onlineUsers.slice().sort(), ['alice', 'bob'])

    // --- token verification: a forged token is rejected ---
    rogue.send({ type: 'register', payload: { userId: 'alice', token: 'not-a-real-token' } })
    const rogueError = await rogue.waitFor('error', 'rogue rejection')
    assert.equal(rogueError.payload.code, 'unauthorized')

    // --- a valid token re-register is accepted ---
    caller.send({
      type: 'register',
      payload: { userId: 'alice', displayName: 'Alice', token: callerToken.payload.token },
    })
    await caller.waitFor('registered', 'caller re-register with token')

    // --- 1:1 call setup ---
    caller.send({ type: 'call:invite', payload: { to: 'bob', video: true, topic: 'alice-bob' } })
    const incoming = await callee.waitFor('call:incoming', 'callee call:incoming')
    const callId = incoming.payload.call.id
    assert.equal(incoming.payload.call.state, 'ringing')
    assert.equal(incoming.payload.call.from, 'alice')
    assert.equal(incoming.payload.call.to, 'bob')
    assert.equal(incoming.payload.call.video, true)

    const ringing = await caller.waitFor(
      'call:state',
      'caller ringing state',
      (message) => message.payload.call.state === 'ringing',
    )
    assert.equal(ringing.payload.call.id, callId)

    // --- callee accepts ---
    callee.send({ type: 'call:accept', payload: { callId } })
    const acceptedCaller = await caller.waitFor(
      'call:state',
      'caller accepted state',
      (message) => message.payload.call.state === 'accepted',
    )
    assert.equal(acceptedCaller.payload.call.id, callId)
    await callee.waitFor(
      'call:state',
      'callee accepted state',
      (message) => message.payload.call.state === 'accepted',
    )

    // --- SDP offer / answer relay, carrying the sender's kind ---
    caller.send({ type: 'sdp', payload: { callId, sdp: { type: 'offer', sdp: 'v=0\r\no=- offer' }, kind: 'video' } })
    const offer = await callee.waitFor('sdp', 'callee SDP offer')
    assert.equal(offer.payload.callId, callId)
    assert.equal(offer.payload.from, 'alice')
    assert.equal(offer.payload.sdp.type, 'offer')
    assert.equal(offer.payload.kind, 'video')

    callee.send({ type: 'sdp', payload: { callId, sdp: { type: 'answer', sdp: 'v=0\r\no=- answer' }, kind: 'video' } })
    const answer = await caller.waitFor('sdp', 'caller SDP answer')
    assert.equal(answer.payload.callId, callId)
    assert.equal(answer.payload.from, 'bob')
    assert.equal(answer.payload.sdp.type, 'answer')
    assert.equal(answer.payload.kind, 'video')

    // --- ICE trickle both directions ---
    caller.send({
      type: 'ice',
      payload: {
        callId,
        candidate: {
          candidate: 'candidate:1 1 udp 2113937151 127.0.0.1 5000 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      },
    })
    const iceToCallee = await callee.waitFor('ice', 'callee ICE candidate')
    assert.equal(iceToCallee.payload.from, 'alice')
    assert.ok(iceToCallee.payload.candidate.candidate.startsWith('candidate:1'))

    callee.send({
      type: 'ice',
      payload: {
        callId,
        candidate: {
          candidate: 'candidate:2 1 udp 2113937151 127.0.0.1 5001 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      },
    })
    const iceToCaller = await caller.waitFor('ice', 'caller ICE candidate')
    assert.equal(iceToCaller.payload.from, 'bob')

    // --- media state (mute / camera) is relayed, never a renegotiation ---
    caller.send({ type: 'media', payload: { callId, kind: 'video', muted: true, video: true } })
    const mediaToCallee = await callee.waitFor('media', 'callee media state')
    assert.equal(mediaToCallee.payload.callId, callId)
    assert.equal(mediaToCallee.payload.from, 'alice')
    assert.equal(mediaToCallee.payload.muted, true)
    assert.equal(mediaToCallee.payload.video, true)
    assert.equal(mediaToCallee.payload.kind, 'video')

    // --- LiveKit room token (group-capable room join) ---
    caller.send({ type: 'room:token', payload: { room: 'alice-bob', group: false } })
    const roomToken = await caller.waitFor('room:token', 'caller room token')
    assert.equal(roomToken.payload.room, 'alice-bob')
    assert.equal(roomToken.payload.url, config.livekit.url)
    assert.equal(roomToken.payload.token.split('.').length, 3, 'LiveKit access token is a signed JWT')

    // --- the state machine rejects an illegal transition ---
    // The call is already `accepted`, so a decline is illegal. Once a call has
    // left `ringing`, an illegal transition reports ALREADY_TERMINATED — the
    // conflict code the client resyncs on — rather than invalid_state.
    callee.send({ type: 'call:decline', payload: { callId } })
    const illegal = await callee.waitFor('error', 'illegal transition rejection')
    assert.equal(illegal.payload.code, 'ALREADY_TERMINATED')

    // --- end the call (either party may end) ---
    caller.send({ type: 'call:end', payload: { callId } })
    const endedCaller = await caller.waitFor(
      'call:state',
      'caller ended state',
      (message) => message.payload.call.state === 'ended',
    )
    assert.equal(endedCaller.payload.call.id, callId)
    const endedCallee = await callee.waitFor(
      'call:state',
      'callee ended state',
      (message) => message.payload.call.state === 'ended',
    )
    assert.equal(endedCallee.payload.call.id, callId)

    // --- the caller may own the call id (client-generated, used by the app) ---
    const clientCallId = 'client-owned-call-1'
    caller.send({ type: 'call:invite', payload: { to: 'bob', video: false, callId: clientCallId } })
    const ownedIncoming = await callee.waitFor('call:incoming', 'callee owned call:incoming')
    assert.equal(ownedIncoming.payload.call.id, clientCallId)
    // Reusing an id is rejected so two calls can never collide on the same id.
    caller.send({ type: 'call:invite', payload: { to: 'bob', video: false, callId: clientCallId } })
    const duplicateCall = await caller.waitFor('error', 'duplicate call id rejection')
    assert.equal(duplicateCall.payload.code, 'call_exists')
    caller.send({ type: 'call:end', payload: { callId: clientCallId } })
    await caller.waitFor(
      'call:state',
      'caller owned call ended',
      (message) => message.payload.call.state === 'ended' && message.payload.call.id === clientCallId,
    )
    await callee.waitFor(
      'call:state',
      'callee owned call ended',
      (message) => message.payload.call.state === 'ended' && message.payload.call.id === clientCallId,
    )

    // --- ring timeout: an unanswered call resolves server-side ---
    // A caller that never gets an answer (or simply disappears) must not leave
    // the callee ringing forever; the server marks the call missed on its own.
    caller.send({ type: 'call:invite', payload: { to: 'bob', video: false } })
    const timeoutIncoming = await callee.waitFor('call:incoming', 'callee timeout call:incoming')
    const timeoutCallId = timeoutIncoming.payload.call.id
    const timedOutCaller = await caller.waitFor(
      'call:state',
      'caller ring timed out',
      (message) => message.payload.call.id === timeoutCallId && message.payload.call.state === 'missed',
    )
    assert.equal(timedOutCaller.payload.call.state, 'missed')
    await callee.waitFor(
      'call:state',
      'callee ring timed out',
      (message) => message.payload.call.id === timeoutCallId && message.payload.call.state === 'missed',
    )

    // --- heartbeat ping/pong and malformed-frame handling ---
    caller.send({ type: 'ping', payload: {} })
    await caller.waitFor('pong', 'caller pong')

    caller.send({ type: 'totally-not-a-real-message' })
    const invalid = await caller.waitFor('error', 'caller invalid-message error')
    assert.equal(invalid.payload.code, 'invalid_message')

    console.log(`signaling smoke test passed on port ${port}`)
  } finally {
    caller.close()
    callee.close()
    rogue.close()
    await server.close()
  }
}

run().catch((error: unknown) => {
  console.error(`signaling smoke test failed: ${(error as Error).message}`)
  process.exitCode = 1
})
