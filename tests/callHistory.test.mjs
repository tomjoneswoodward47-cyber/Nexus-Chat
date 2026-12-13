import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CALL_MESSAGE_TYPE,
  CALL_OUTCOMES,
  callHistorySnippet,
  decodeCallHistory,
  describeCallHistory,
  encodeCallHistory,
  formatCallDuration,
  historyOutcomeFromTrace,
} from '../src/lib/callHistory.js'

const CALLER = 'user-caller'
const CALLEE = 'user-callee'

function record(overrides = {}) {
  return {
    callId: 'call-1',
    kind: 'voice',
    outcome: CALL_OUTCOMES.COMPLETED,
    duration: 0,
    callerId: CALLER,
    startedAt: null,
    endedAt: '2026-10-20T12:00:00.000Z',
    ...overrides,
  }
}

test('a call row round-trips through encode/decode', () => {
  const decoded = decodeCallHistory(encodeCallHistory(record({ kind: 'video', outcome: CALL_OUTCOMES.MISSED, callerId: CALLER })))

  assert.equal(decoded.callId, 'call-1')
  assert.equal(decoded.kind, 'video')
  assert.equal(decoded.outcome, CALL_OUTCOMES.MISSED)
  assert.equal(decoded.callerId, CALLER)
  assert.equal(decoded.endedAt, '2026-10-20T12:00:00.000Z')
})

test('encoding normalises an unknown kind to voice and an unknown outcome to completed', () => {
  const decoded = decodeCallHistory(encodeCallHistory({ callId: 'x', kind: 'weird', outcome: 'nope' }))

  assert.equal(decoded.kind, 'voice')
  assert.equal(decoded.outcome, CALL_OUTCOMES.COMPLETED)
})

test('decoding rejects anything that is not a v1 call payload', () => {
  assert.equal(decodeCallHistory('hello'), null)
  assert.equal(decodeCallHistory(''), null)
  assert.equal(decodeCallHistory(undefined), null)
  assert.equal(decodeCallHistory(null), null)
  assert.equal(decodeCallHistory('[1,2,3]'), null)
  // A newer protocol version, or a payload missing a valid outcome, is ignored.
  assert.equal(decodeCallHistory('{"v":2,"outcome":"missed"}'), null)
  assert.equal(decodeCallHistory('{"v":1,"outcome":"nope"}'), null)
})

test('call-history outcomes are derived from the call-trace vocabulary', () => {
  assert.equal(historyOutcomeFromTrace('declined'), CALL_OUTCOMES.DECLINED)
  assert.equal(historyOutcomeFromTrace('busy'), CALL_OUTCOMES.BUSY)
  assert.equal(historyOutcomeFromTrace('unreachable'), CALL_OUTCOMES.UNREACHABLE)
  assert.equal(historyOutcomeFromTrace('no_answer'), CALL_OUTCOMES.MISSED)
  assert.equal(historyOutcomeFromTrace('missed'), CALL_OUTCOMES.MISSED)
  // A trace that ends without any media ever flowing is a cancelled call, not a
  // completed one — the `connected` flag is what distinguishes them.
  assert.equal(historyOutcomeFromTrace('failed', { connected: true }), CALL_OUTCOMES.COMPLETED)
  assert.equal(historyOutcomeFromTrace('failed', { connected: false }), CALL_OUTCOMES.CANCELLED)
  assert.equal(historyOutcomeFromTrace('completed', { connected: true }), CALL_OUTCOMES.COMPLETED)
  assert.equal(historyOutcomeFromTrace('completed'), CALL_OUTCOMES.CANCELLED)
})

test('call durations render as m:ss and h:mm:ss', () => {
  assert.equal(formatCallDuration(0), '0:00')
  assert.equal(formatCallDuration(5), '0:05')
  assert.equal(formatCallDuration(65), '1:05')
  assert.equal(formatCallDuration(600), '10:00')
  assert.equal(formatCallDuration(3661), '1:01:01')
})

test('a missed call reads as "Missed" for the callee and "No answer" for the caller', () => {
  const row = record({ outcome: CALL_OUTCOMES.MISSED })

  const callee = describeCallHistory(row, CALLEE)
  assert.equal(callee.label, 'Missed voice call')
  assert.equal(callee.missed, true)
  assert.equal(callee.isOutgoing, false)

  const caller = describeCallHistory(row, CALLER)
  assert.equal(caller.label, 'No answer')
  assert.equal(caller.missed, false)
  assert.equal(caller.isOutgoing, true)
})

test('the missed-call label names the call type', () => {
  const callee = describeCallHistory(record({ kind: 'video', outcome: CALL_OUTCOMES.MISSED }), CALLEE)

  assert.equal(callee.label, 'Missed video call')
  assert.equal(callee.isVideo, true)
  assert.equal(callee.missed, true)
})

test('busy, declined and unreachable outcomes read differently per side', () => {
  assert.equal(describeCallHistory(record({ outcome: CALL_OUTCOMES.BUSY }), CALLEE).label, 'Missed voice call')
  assert.equal(describeCallHistory(record({ outcome: CALL_OUTCOMES.BUSY }), CALLER).label, 'Contact was busy')
  assert.equal(describeCallHistory(record({ outcome: CALL_OUTCOMES.DECLINED }), CALLER).label, 'Call declined')
  assert.equal(describeCallHistory(record({ outcome: CALL_OUTCOMES.DECLINED }), CALLEE).label, 'You declined voice call')
  assert.equal(describeCallHistory(record({ kind: 'video', outcome: CALL_OUTCOMES.UNREACHABLE }), CALLER).label, 'Video call — not delivered')
  assert.equal(describeCallHistory(record({ outcome: CALL_OUTCOMES.UNREACHABLE }), CALLEE).label, 'Missed voice call')
})

test('a completed call names its direction and type', () => {
  const row = record({ kind: 'video', outcome: CALL_OUTCOMES.COMPLETED, duration: 125 })

  assert.equal(describeCallHistory(row, CALLER).label, 'Outgoing video call')
  assert.equal(describeCallHistory(row, CALLEE).label, 'Incoming video call')
  assert.equal(describeCallHistory(row, CALLER).missed, false)
})

test('the contact-list snippet adds a duration to completed calls only', () => {
  const completed = encodeCallHistory(record({ outcome: CALL_OUTCOMES.COMPLETED, duration: 65 }))
  const missed = encodeCallHistory(record({ outcome: CALL_OUTCOMES.MISSED }))

  assert.equal(callHistorySnippet(completed, CALLER), 'Outgoing voice call · 1:05')
  assert.equal(callHistorySnippet(missed, CALLEE), 'Missed voice call')
  // A body that is not a call payload falls back to the generic label.
  assert.equal(callHistorySnippet('not-json', CALLEE), 'Call')
  assert.equal(callHistorySnippet(undefined, CALLEE), 'Call')
})

test('the call message type is stable', () => {
  assert.equal(CALL_MESSAGE_TYPE, 'call')
})
