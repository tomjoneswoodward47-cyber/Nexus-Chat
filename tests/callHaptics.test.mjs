import test from 'node:test'
import assert from 'node:assert/strict'
import { startCallVibration, stopCallVibration } from '../src/lib/callHaptics.js'

test('browser vibration starts and stops with the call ringer', async () => {
  const calls = []
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { vibrate: (pattern) => { calls.push(pattern); return true } },
  })
  delete globalThis.Capacitor

  assert.equal(await startCallVibration(), true)
  assert.deepEqual(calls[0], [0, 180, 120, 180, 520, 180, 120, 180, 620])
  await stopCallVibration()
  assert.equal(calls.at(-1), 0)
})
