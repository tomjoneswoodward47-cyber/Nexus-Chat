import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CALL_TRACE,
  TRACE_STORAGE_KEY,
  createCallTraceStore,
  detectPlatform,
  outcomeFromError,
  refHash,
  traceToRow,
} from '../src/lib/callTrace.js'
import { flushCallTraces, isOnline } from '../src/lib/callTraceSync.js'

// Minimal in-memory Storage so the durable buffer can be exercised without a
// browser and, crucially, rebuilt to simulate the process restarting.
function memoryStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
  }
}

test('a session records a contiguous ordered timeline and seals with outcome + duration', () => {
  let clock = 1000
  const store = createCallTraceStore({ storage: memoryStorage(), now: () => clock })

  store.startSession({ callId: 'c1', direction: 'outgoing', kind: 'voice', peerRef: refHash('peer-1'), at: 1000 })
  clock = 1100
  store.record('c1', CALL_TRACE.INITIATED, { kind: 'voice' })
  clock = 2000
  store.record('c1', CALL_TRACE.CONNECTED)
  clock = 9000
  const session = store.endSession('c1', { outcome: 'completed' })

  assert.deepEqual(session.events.map((event) => event.seq), [0, 1, 2])
  assert.deepEqual(session.events.map((event) => event.type), ['initiated', 'connected', 'ended'])
  assert.equal(session.eventCount, 3)
  assert.equal(session.startedAt, 1000)
  assert.equal(session.endedAt, 9000)
  assert.equal(session.durationMs, 8000)
  assert.equal(session.outcome, 'completed')
  assert.equal(session.synced, false)
})

test('startSession is idempotent per call id', () => {
  const store = createCallTraceStore({ storage: memoryStorage() })
  const first = store.startSession({ callId: 'dup', direction: 'outgoing', kind: 'voice' })
  store.record('dup', CALL_TRACE.INITIATED)
  const second = store.startSession({ callId: 'dup', direction: 'outgoing', kind: 'video' })
  assert.equal(first, second)
  assert.equal(store.size(), 1)
  assert.equal(store.getSession('dup').events.length, 1)
})

test('the timeline survives a process restart because it is persisted', () => {
  const storage = memoryStorage()
  const first = createCallTraceStore({ storage, now: () => 5 })
  first.startSession({ callId: 'c2', direction: 'incoming', kind: 'video' })
  first.record('c2', CALL_TRACE.RECEIVED)

  // The process is terminated mid-call, then a fresh store is built over the
  // same storage. The un-ended timeline is still there, intact.
  const second = createCallTraceStore({ storage, now: () => 99 })
  const session = second.getSession('c2')
  assert.ok(session)
  assert.equal(session.direction, 'incoming')
  assert.equal(session.kind, 'video')
  assert.equal(session.endedAt, null)
  assert.equal(session.events.length, 1)
  assert.equal(session.events[0].type, 'received')
})

test('synced sessions leave the pending set and only changed ones return', () => {
  const store = createCallTraceStore({ storage: memoryStorage() })
  store.startSession({ callId: 'c3', direction: 'outgoing', kind: 'voice' })
  assert.equal(store.listPending().length, 1)

  store.markSynced(['c3'])
  assert.equal(store.listPending().length, 0)

  // A new event re-opens the session for upload.
  store.record('c3', CALL_TRACE.MUTE, { muted: true })
  assert.equal(store.listPending().length, 1)
})

test('identifiers are hashed to stable, non-reversible references', () => {
  assert.equal(refHash(''), null)
  assert.match(refHash('abc'), /^[0-9a-f]{16}$/)
  assert.equal(refHash('abc'), refHash('abc'))
  assert.notEqual(refHash('abc'), refHash('abd'))
})

test('user-facing ending text maps to a stable machine-readable outcome', () => {
  assert.equal(outcomeFromError(''), 'completed')
  assert.equal(outcomeFromError('No answer'), 'no_answer')
  assert.equal(outcomeFromError('Call declined'), 'declined')
  assert.equal(outcomeFromError('That contact is already on a call'), 'busy')
  assert.equal(outcomeFromError('Missed call'), 'missed')
  assert.equal(outcomeFromError('That contact could not be reached'), 'unreachable')
  assert.equal(outcomeFromError('The call connection was lost'), 'connection_lost')
  assert.equal(outcomeFromError('The call could not be established'), 'failed')
})

test('a session maps to a call_traces row with ISO timestamps and a privacy hash', () => {
  const store = createCallTraceStore({ storage: memoryStorage(), now: () => 1700000000000 })
  store.startSession({
    callId: 'c4',
    direction: 'outgoing',
    kind: 'video',
    peerRef: refHash('peer-x'),
    chatIdRef: refHash('chat-x'),
    engine: 'webrtc',
    platform: 'web',
  })
  store.record('c4', CALL_TRACE.INITIATED)
  store.endSession('c4', { outcome: 'completed', at: 1700000060000 })

  const row = traceToRow(store.getSession('c4'), 'user-1')
  assert.equal(row.user_id, 'user-1')
  assert.equal(row.call_id, 'c4')
  assert.equal(row.schema_version, 1)
  assert.equal(row.engine, 'webrtc')
  assert.equal(row.platform, 'web')
  assert.equal(row.duration_ms, 60000)
  assert.equal(row.event_count, 2)
  assert.equal(row.started_at, new Date(1700000000000).toISOString())
  assert.equal(row.ended_at, new Date(1700000060000).toISOString())
  // Raw identifiers must never appear in the row.
  assert.notEqual(row.peer_ref, 'peer-x')
  assert.match(row.peer_ref, /^[0-9a-f]{16}$/)
})

test('the outbox upserts pending sessions and only marks delivered ones synced', async () => {
  const store = createCallTraceStore({ storage: memoryStorage() })
  store.startSession({ callId: 'ok', direction: 'outgoing', kind: 'voice' })
  store.startSession({ callId: 'bad', direction: 'incoming', kind: 'voice' })

  const upserts = []
  const client = {
    from(table) {
      assert.equal(table, 'call_traces')
      return {
        upsert: async (row, options) => {
          upserts.push({ row, options })
          return row.call_id === 'bad' ? { error: { message: 'rejected' } } : { error: null }
        },
      }
    },
  }

  const result = await flushCallTraces(store, { client, userId: 'u1', online: true })
  assert.equal(result.synced, 1)
  assert.equal(upserts.length, 2)
  assert.equal(upserts[0].options.onConflict, 'user_id,call_id')
  assert.deepEqual(store.listPending().map((session) => session.callId), ['bad'])
})

test('the outbox is a no-op while offline and keeps every session pending', async () => {
  const store = createCallTraceStore({ storage: memoryStorage() })
  store.startSession({ callId: 'off1', direction: 'outgoing', kind: 'voice' })

  let touched = false
  const client = { from() { touched = true; return { upsert: async () => ({ error: null }) } } }

  const result = await flushCallTraces(store, { client, userId: 'u1', online: false })
  assert.equal(result.skipped, true)
  assert.equal(result.synced, 0)
  assert.equal(touched, false)
  assert.equal(store.listPending().length, 1)
})

test('the outbox skips without an authenticated user', async () => {
  const store = createCallTraceStore({ storage: memoryStorage() })
  store.startSession({ callId: 'anon', direction: 'outgoing', kind: 'voice' })
  const result = await flushCallTraces(store, { client: { from: () => ({ upsert: async () => ({ error: null }) }) }, userId: null })
  assert.equal(result.skipped, true)
  assert.equal(store.listPending().length, 1)
})

test('the buffer is bounded and drops the oldest synced session first', () => {
  const store = createCallTraceStore({ storage: memoryStorage(), limit: 2 })
  store.startSession({ callId: 'a', direction: 'outgoing', kind: 'voice' })
  store.startSession({ callId: 'b', direction: 'outgoing', kind: 'voice' })
  store.markSynced(['a'])
  store.startSession({ callId: 'c', direction: 'outgoing', kind: 'voice' })

  // 'a' was already delivered, so it is the one sacrificed — the two unsynced
  // sessions survive.
  assert.equal(store.size(), 2)
  assert.equal(store.getSession('a'), null)
  assert.ok(store.getSession('b'))
  assert.ok(store.getSession('c'))
})

test('storage keys and platform detection are stable', () => {
  assert.equal(TRACE_STORAGE_KEY, 'nexus-call-traces-v1')
  assert.equal(detectPlatform(), 'web')
  assert.equal(typeof isOnline(), 'boolean')
})
