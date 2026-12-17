import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CALL_EVENTS,
  CALL_CHANNEL_EVENTS,
  INBOX_EVENTS,
  buildMediaPayload,
  buildRingPayload,
  callChannelName,
  createCallId,
  inboxChannelName,
  matchesCall,
  normalizeCallKind,
} from '../src/lib/callSignaling.js'

test('inbox and per-call channel names are namespaced and reject empty ids', () => {
  assert.equal(inboxChannelName(' user-1 '), 'nexus-call-inbox:user-1')
  assert.equal(callChannelName('  c-1  '), 'nexus-call:c-1')
  assert.equal(inboxChannelName(''), '')
  assert.equal(inboxChannelName(null), '')
  assert.equal(callChannelName('   '), '')
  // The two kinds must never collide on the same Realtime topic.
  assert.notEqual(inboxChannelName('x'), callChannelName('x'))
})

test('call control and handshake events stay separated', () => {
  assert.deepEqual(INBOX_EVENTS, ['ring', 'ringing', 'ready', 'decline', 'busy', 'hangup', 'claim', 'transfer', 'cancel'])
  assert.deepEqual(CALL_CHANNEL_EVENTS, ['offer', 'answer', 'ice', 'media', 'progress', 'early-media'])
  assert.equal(new Set([...INBOX_EVENTS, ...CALL_CHANNEL_EVENTS]).size, 15)
  // `claim` is inbox-scoped: it lets a user's own devices stand down a call that
  // one of them already answered, and must never appear on the per-call channel.
  assert.ok(INBOX_EVENTS.includes(CALL_EVENTS.CLAIM))
  assert.ok(!CALL_CHANNEL_EVENTS.includes(CALL_EVENTS.CLAIM))
  // `transfer` is inbox-scoped too: it hands the peer off to a third contact
  // over the peer's inbox, and never rides the per-call channel.
  assert.ok(INBOX_EVENTS.includes(CALL_EVENTS.TRANSFER))
  assert.ok(!CALL_CHANNEL_EVENTS.includes(CALL_EVENTS.TRANSFER))
})

test('createCallId returns a distinct id per call', () => {
  const ids = new Set(Array.from({ length: 100 }, () => createCallId()))
  assert.equal(ids.size, 100)
  for (const id of ids) assert.ok(id.trim().length > 0)
})

test('buildRingPayload trims values, defaults the caller name and the kind', () => {
  const payload = buildRingPayload({
    callId: ' c1 ',
    chatId: ' chat-9 ',
    caller: { id: ' u2 ', name: '   ', avatar: null },
  })
  assert.deepEqual(payload, {
    callId: 'c1',
    chatId: 'chat-9',
    fromUserId: 'u2',
    fromName: 'Nexus user',
    fromAvatar: null,
    kind: 'voice',
    seq: 1,
    expiresAt: null,
    status: 'RINGING',
  })
  assert.equal(buildRingPayload({ caller: { id: 'u2', name: 'Ada', avatar: 'a.png' } }).fromAvatar, 'a.png')
  assert.equal(buildRingPayload({ caller: { id: 'u2' }, kind: 'video' }).kind, 'video')
  assert.equal(buildRingPayload({ caller: { id: 'u2' }, kind: ' VIDEO ' }).kind, 'video')
  assert.equal(buildRingPayload({ caller: { id: 'u2' }, kind: 'nonsense' }).kind, 'voice')
})

test('normalizeCallKind only accepts an explicit video kind', () => {
  assert.equal(normalizeCallKind('video'), 'video')
  assert.equal(normalizeCallKind(' Video '), 'video')
  assert.equal(normalizeCallKind('voice'), 'voice')
  assert.equal(normalizeCallKind(undefined), 'voice')
  assert.equal(normalizeCallKind(null), 'voice')
  assert.equal(normalizeCallKind(0), 'voice')
})

test('buildMediaPayload reports mute and camera state as booleans', () => {
  assert.deepEqual(buildMediaPayload({ callId: ' c1 ', kind: 'video', muted: true, video: 1 }), {
    callId: 'c1',
    kind: 'video',
    muted: true,
    video: true,
  })
  assert.deepEqual(buildMediaPayload({ callId: 'c1' }), {
    callId: 'c1',
    kind: 'voice',
    muted: false,
    video: false,
  })
})

test('matchesCall only accepts the payload of the call in progress', () => {
  const call = { id: 'c1' }
  assert.equal(matchesCall({ callId: 'c1' }, call), true)
  assert.equal(matchesCall({ callId: 'c2' }, call), false)
  assert.equal(matchesCall({}, call), false)
  assert.equal(matchesCall(null, call), false)
  assert.equal(matchesCall({ callId: 'c1' }, null), false)
  // A stale hangup from an earlier call must not end the current one.
  assert.equal(matchesCall({ callId: 'c0' }, { id: 'c1' }), false)
})
