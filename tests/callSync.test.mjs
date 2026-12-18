import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCallSync } from '../src/lib/callSync.js'

function fakeTones() {
  return {
    starts: 0,
    stops: 0,
    stopRinger() { this.stops += 1 },
    startRinger() { this.starts += 1 },
    stopAll() { this.stops += 1 },
  }
}

test('incoming ring uses monotonic seq and ignores older duplicates', () => {
  const tones = fakeTones()
  const dismissed = []
  const sync = createCallSync({ toneController: tones, BroadcastChannelImpl: null, onDismiss: (id, reason) => dismissed.push([id, reason]) })
  assert.equal(sync.handleIncomingCallEvent({ callId: 'c1', seq: 1, status: 'RINGING' }), true)
  assert.equal(sync.handleIncomingCallEvent({ callId: 'c1', seq: 1, status: 'RINGING' }), false)
  assert.equal(tones.starts, 1)
})

test('terminal state stops alert once and does not reopen an older ring', () => {
  const tones = fakeTones()
  const sync = createCallSync({ toneController: tones, BroadcastChannelImpl: null })
  sync.handleIncomingCallEvent({ callId: 'c2', seq: 2, status: 'RINGING' })
  sync.handleCallState({ callId: 'c2', seq: 3, status: 'ACCEPTED' })
  assert.equal(sync.activeAlertCallId, null)
  assert.equal(sync.handleIncomingCallEvent({ callId: 'c2', seq: 2, status: 'RINGING' }), false)
})

test('accept conflict dismisses the local alert', async () => {
  const tones = fakeTones()
  const sync = createCallSync({ toneController: tones, BroadcastChannelImpl: null })
  sync.handleIncomingCallEvent({ callId: 'c3', seq: 1, status: 'RINGING' })
  const accepted = await sync.acceptCall('c3', async () => ({ conflict: true, seq: 2 }))
  assert.equal(accepted, false)
  assert.equal(sync.activeAlertCallId, null)
})

test('native ringing and route sources preserve continuous lifecycle and settings', () => {
  const android = readFileSync(new URL('../android/app/src/main/java/com/nexus/chat/app/IncomingCallService.java', import.meta.url), 'utf8')
  const ios = readFileSync(new URL('../ios/App/App/NexusPushPlugin.swift', import.meta.url), 'utf8')
  assert.match(android, /RingtoneManager\.getDefaultUri\(RingtoneManager\.TYPE_RINGTONE\)/)
  assert.match(android, /ringer\.setLooping\(true\)/)
  assert.match(android, /RINGER_MODE_SILENT/)
  assert.match(android, /stopRingerAndVibration/)
  assert.match(ios, /CXProviderConfiguration/)
  assert.match(ios, /reportNewIncomingCall/)
  assert.doesNotMatch(ios, /ringtoneSound\s*=/)
})
