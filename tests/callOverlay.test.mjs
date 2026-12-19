import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Source "contract" checks for the call surface. The overlay is presentation
// logic, so the guarantees that matter here — every call state is represented
// and visually distinct, the motion lives in the global stylesheet and respects
// reduced motion, quality is surfaced, and controls stay accessible — are
// asserted against the shipped source plus the stylesheet.

function sourceOf(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

const overlay = sourceOf('../src/components/chat/VoiceCallOverlay.jsx')
const css = sourceOf('../src/index.css')

test('the overlay distinguishes every call state with a phase', () => {
  assert.ok(overlay.includes('function callPhase(call)'))
  assert.ok(overlay.includes("if (call.state === 'ended') return 'ended'"))
  assert.ok(overlay.includes("if (call.state === 'connected') return call.reconnecting ? 'reconnecting' : 'connected'"))
  assert.ok(overlay.includes("if (call.state === 'connecting') return 'connecting'"))
  assert.ok(overlay.includes("return call.direction === 'incoming' ? 'incoming' : 'outgoing'"))
  // The phase is exposed on the root so each state is addressable in tests/CSS.
  assert.ok(overlay.includes('data-call-phase={phase}'))
})

test('each state has a matching animated status indicator', () => {
  // Ringing: two expanding pulse rings behind the peer avatar.
  assert.ok(overlay.includes('function RingPulses({ active })'))
  assert.ok(overlay.includes('<RingPulses active={isRinging} />'))
  // Connecting / reconnecting: animated trailing dots.
  assert.ok(overlay.includes('function ConnectingDots()'))
  assert.ok(overlay.includes('{showDots && <ConnectingDots />}'))
  // Connected: a breathing glow around the avatar.
  assert.ok(overlay.includes("${connected ? 'call-breathe' : ''}"))
})

test('the overlay keeps the status labels for every state', () => {
  assert.ok(overlay.includes("return call.direction === 'incoming' ? `Incoming ${kind}` : 'Calling…'"))
  assert.ok(overlay.includes("if (call.state === 'connecting') return 'Connecting…'"))
  assert.ok(overlay.includes("return call.reconnecting ? 'Reconnecting…' : formatDuration(call.duration)"))
  assert.ok(overlay.includes("return 'Call ended'"))
})

test('live call quality is surfaced with a signal meter', () => {
  assert.ok(overlay.includes('const QUALITY_LEVELS = { low: 1, medium: 2, high: 3 }'))
  assert.ok(overlay.includes('function QualityMeter({ quality })'))
  assert.ok(overlay.includes('aria-label={`Call quality ${quality}`}'))
  assert.ok(overlay.includes('<QualityMeter quality={call.quality} />'))
})

test('participant tiles animate in as the peer joins', () => {
  // The remote surface and the local self-view are separate, staggered tiles.
  assert.ok(overlay.includes('call-tile'))
  assert.ok(overlay.includes('call-tile-delay'))
})

test('media controls give press feedback and stay accessible', () => {
  assert.ok(overlay.includes('active:scale-[0.98]'))
  assert.ok(overlay.includes('focus-visible:ring-2 focus-visible:ring-white/70'))
  assert.ok(overlay.includes('aria-pressed={pressed}'))
  assert.ok(overlay.includes('aria-label={label}'))
  // The decorative layers are hidden from assistive tech.
  assert.ok(overlay.includes('aria-hidden="true"'))
})

test('the ended state shows the status but hides the controls', () => {
  assert.ok(overlay.includes("const controls = call.state !== 'ended' && ("))
  assert.ok(overlay.includes("return 'Call ended'"))
})

test('call animations live in the global stylesheet', () => {
  for (const keyframe of [
    'call-overlay-in',
    'call-rise-in',
    'call-tile-in',
    'call-bar-rise',
    'call-bar-drop',
    'call-ring-pulse',
    'call-dot-pulse',
    'call-breathe',
    'call-aurora-drift',
  ]) {
    assert.ok(css.includes(`@keyframes ${keyframe}`), `missing @keyframes ${keyframe}`)
  }
  for (const cls of [
    '.call-overlay {',
    '.call-rise {',
    '.call-tile {',
    '.call-bar {',
    '.call-bar-top {',
    '.call-ring {',
    '.call-dot {',
    '.call-breathe {',
    '.call-aurora {',
    '.call-safe-bottom {',
  ]) {
    assert.ok(css.includes(cls), `missing ${cls}`)
  }
})

test('animations respect the reduced-motion preference', () => {
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'))
  assert.ok(css.includes('animation-duration: 0.01ms !important'))
})

test('the call surface is responsive and honours the device safe area', () => {
  // The self-view tile grows on larger screens.
  assert.ok(overlay.includes('sm:h-44 sm:w-32'))
  // The control bar clears the home indicator / gesture bar on native.
  assert.ok(overlay.includes('call-safe-bottom'))
  assert.ok(css.includes('env(safe-area-inset-bottom'))
})
