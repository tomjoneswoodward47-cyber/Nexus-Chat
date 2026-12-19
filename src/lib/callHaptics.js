import { DEFAULT_VIBRATE_PATTERN } from './ringtones.manifest.ts'

const NATIVE_PUSH_PLUGIN = 'NexusPush'

function nativePushPlugin() {
  const capacitor = globalThis.Capacitor
  if (!capacitor?.isNativePlatform?.()) return null
  const existing = capacitor.Plugins?.[NATIVE_PUSH_PLUGIN]
  if (existing) return existing
  if (typeof capacitor.registerPlugin === 'function') {
    try { return capacitor.registerPlugin(NATIVE_PUSH_PLUGIN) } catch { return null }
  }
  return null
}

/**
 * Starts the continuous rhythmic vibration for an incoming call.
 *
 * `pattern` is the millisecond on/off pulse paired to the selected ringtone
 * (see `ringtones.manifest`); it defaults to the shared call pulse.
 */
export async function startCallVibration(pattern = DEFAULT_VIBRATE_PATTERN) {
  const pulses = Array.isArray(pattern) && pattern.length ? pattern : DEFAULT_VIBRATE_PATTERN
  const plugin = nativePushPlugin()
  if (plugin && typeof plugin.startVibration === 'function') {
    try {
      await plugin.startVibration({ pattern: pulses })
      return true
    } catch {
      // Fall through to the browser vibration API.
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { return navigator.vibrate(pulses) } catch { return false }
  }
  return false
}

export async function stopCallVibration() {
  const plugin = nativePushPlugin()
  if (plugin && typeof plugin.stopVibration === 'function') {
    try { await plugin.stopVibration() } catch { /* native vibration may already be stopped */ }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(0) } catch { /* already stopped */ }
  }
}
