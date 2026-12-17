import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CALL_TONE_STATES,
  createCallToneState,
  reduceCallToneState,
} from '../src/lib/callToneState.js'

test('180 ringing starts local ringback and 200 answers stop it', () => {
  let state = createCallToneState()
  state = reduceCallToneState(state, { type: 'ringing-180' })
  assert.equal(state.state, CALL_TONE_STATES.RINGBACK)
  state = reduceCallToneState(state, { type: 'answered-200' })
  assert.equal(state.state, CALL_TONE_STATES.ACTIVE)
  assert.equal(state.earlyMediaActive, false)
})

test('183 early media suppresses ringback across a later 180', () => {
  let state = reduceCallToneState(createCallToneState(), { type: 'ringing-180' })
  state = reduceCallToneState(state, { type: 'early-media-183' })
  assert.equal(state.state, CALL_TONE_STATES.EARLY_MEDIA)
  assert.equal(state.earlyMediaActive, true)
  state = reduceCallToneState(state, { type: 'ringing-180' })
  assert.equal(state.state, CALL_TONE_STATES.EARLY_MEDIA)
  assert.equal(state.earlyMediaActive, true)
})

test('callee ringer starts on ring and every terminal transition stops it', () => {
  for (const type of ['answered-200', 'declined-603', 'rejected-607', 'canceled-487', 'cancel', 'hangup', 'timeout', 'network-drop']) {
    let state = reduceCallToneState(createCallToneState(), { type: 'incoming-ring' })
    assert.equal(state.state, CALL_TONE_STATES.RINGER)
    state = reduceCallToneState(state, { type })
    assert.equal(state.state, type === 'answered-200'
      ? CALL_TONE_STATES.ACTIVE
      : CALL_TONE_STATES.ENDED)
  }
})

test('486 busy, 487 cancel, and 603 decline terminate ringback', () => {
  for (const type of ['declined-486', 'canceled-487', 'declined-603', 'rejected-607']) {
    const state = reduceCallToneState(
      reduceCallToneState(createCallToneState(), { type: 'ringing-180' }),
      { type },
    )
    assert.equal(state.state, CALL_TONE_STATES.ENDED)
  }
})
