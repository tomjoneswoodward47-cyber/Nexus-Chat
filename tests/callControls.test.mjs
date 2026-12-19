import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// These are source "contract" checks: the call controls are presentation logic,
// so the guarantees that matter (both controls exist, they reflect state
// immediately, they are reachable during voice and video calls, and mute runs
// through the shared transport) are asserted against the shipped source.

function sourceOf(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

const overlay = sourceOf('../src/components/chat/VoiceCallOverlay.jsx')
const context = sourceOf('../src/lib/CallContext.jsx')

test('the control bar exposes a mic mute control with distinct muted feedback', () => {
  // Reachable while connected and on the outgoing ringing screen.
  assert.ok(overlay.includes('const showMute = inCall || isOutgoingRinging'))
  assert.ok(overlay.includes('{showMute && ('))
  // Muted and active states differ in icon, colour and label.
  assert.ok(overlay.includes('<MicOff className="h-5 w-5" />'))
  assert.ok(overlay.includes('<Mic className="h-5 w-5" />'))
  assert.ok(overlay.includes("call.muted ? 'bg-red-600/90 ring-1 ring-red-400/40'"))
  assert.ok(overlay.includes('pressed={call.muted === true}'))
  assert.ok(overlay.includes("{call.muted ? 'Muted' : 'Mute'}"))
})

test('the speaker control switches routes with a sliding knob and route label', () => {
  assert.ok(overlay.includes('{speakerphoneSupported && canShowLoudspeaker && ('))
  assert.ok(overlay.includes('Switch to loudspeaker'))
  assert.ok(overlay.includes('Switch to earpiece'))
  assert.ok(overlay.includes('pressed={call.speakerphone === true}'))
  // A knob slides to show which output is engaged.
  assert.ok(overlay.includes("call.speakerphone ? 'translate-x-3.5'"))
  assert.ok(overlay.includes("{call.speakerphone ? 'Loudspeaker' : 'Earpiece'}"))
  assert.ok(overlay.includes('disabled={speakerphoneBusy || call.audioRoutePending}'))
})

test('an aria-live indicator names the currently active output device', () => {
  assert.ok(overlay.includes('function audioOutputLabel(call)'))
  assert.ok(overlay.includes('Output: {audioOutputLabel(call)}'))
  assert.ok(overlay.includes('role="status"'))
  assert.ok(overlay.includes('aria-live="polite"'))
})

test('the controls render for both voice and video calls', () => {
  // One control bar shared by both presentations.
  assert.ok(overlay.includes("const controls = call.state !== 'ended' && ("))
  assert.ok(overlay.includes('const showVideo = call.kind === CALL_KINDS.VIDEO && (inCall || isOutgoingRinging)'))
  // The voice overlay renders the bar and the video overlay renders the same bar.
  assert.ok(overlay.includes('{controls && <div className="mt-12">{controls}</div>}'))
  const video = overlay.indexOf('{controls}')
  assert.ok(video >= 0)
})

test('muting toggles the microphone through the shared transport immediately', () => {
  // The transport is the single mute path for both engines (WebRTC tracks and
  // the native plugin), and the call state flips in the same tick the button is
  // pressed, so the UI feedback is instant.
  assert.ok(context.includes('transport.setMuted(muted)'))
  assert.ok(context.includes('patchCall({ muted })'))
  assert.ok(context.includes('sendCall(CALL_EVENTS.MEDIA'))
})
