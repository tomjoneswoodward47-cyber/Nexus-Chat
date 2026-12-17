import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTIVE_CALL_SESSION_KEY,
  clearActiveCallSession,
  readActiveCallSession,
  writeActiveCallSession,
} from '../src/lib/callSessionPersistence.js'

function createMemoryStorage() {
  const values = new Map()
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null },
    setItem(key, value) { values.set(key, String(value)) },
    removeItem(key) { values.delete(key) },
  }
}

test('active call metadata survives a page-session reload', () => {
  const storage = createMemoryStorage()
  const saved = writeActiveCallSession({
    id: 'call-1',
    chatId: 'chat-1',
    direction: 'outgoing',
    peerId: 'peer-1',
    peerName: 'Ada',
    peerAvatar: null,
    kind: 'video',
    state: 'connected',
    muted: true,
    speakerphone: true,
    localVideo: true,
    remoteVideo: true,
    startedAt: 12345,
    rang: true,
  }, 'owner-1', storage)

  assert.equal(saved, true)
  assert.deepEqual(readActiveCallSession(storage), {
    callId: 'call-1',
    ownerId: 'owner-1',
    chatId: 'chat-1',
    direction: 'outgoing',
    peerId: 'peer-1',
    peerName: 'Ada',
    peerAvatar: null,
    kind: 'video',
    state: 'connected',
    muted: true,
    speakerphone: true,
    localVideo: true,
    remoteVideo: true,
    startedAt: 12345,
    rang: true,
  })
})

test('ended or missing calls do not leave stale reload coverage', () => {
  const storage = createMemoryStorage()
  writeActiveCallSession({ id: 'call-1', state: 'connected', peerId: 'peer-1' }, 'owner-1', storage)
  assert.ok(storage.getItem(ACTIVE_CALL_SESSION_KEY))

  writeActiveCallSession({ id: 'call-1', state: 'ended', peerId: 'peer-1' }, 'owner-1', storage)
  assert.equal(readActiveCallSession(storage), null)

  clearActiveCallSession(storage)
  assert.equal(readActiveCallSession(storage), null)
})
