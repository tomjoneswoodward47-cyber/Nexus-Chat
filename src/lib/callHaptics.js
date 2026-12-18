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

export async function startCallVibration() {
  const plugin = nativePushPlugin()
  if (plugin && typeof plugin.startVibration === 'function') {
    try {
      await plugin.startVibration({ pattern: [0, 180, 120, 180, 520, 180, 120, 180, 620] })
      return true
    } catch {
      // Fall through to the browser vibration API.
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { return navigator.vibrate([0, 180, 120, 180, 520, 180, 120, 180, 620]) } catch { return false }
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
