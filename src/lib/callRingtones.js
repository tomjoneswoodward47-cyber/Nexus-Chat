import { RINGTONE_MANIFEST } from './ringtones.manifest.ts'

export const CALL_RINGTONES = RINGTONE_MANIFEST

export function readCallRingtoneId() {
  try {
    return String(globalThis.localStorage?.getItem('nexus.call.ringtone') || 'elegant')
  } catch {
    return 'elegant'
  }
}

export function writeCallRingtoneId(ringtoneId) {
  const preset = CALL_RINGTONES.find((item) => item.id === ringtoneId)
  const id = preset?.id || 'elegant'
  try { globalThis.localStorage?.setItem('nexus.call.ringtone', id) } catch { /* storage unavailable */ }
  return id
}

export async function setNativeCallRingtone(ringtoneId) {
  const capacitor = globalThis.Capacitor
  const plugin = capacitor?.Plugins?.NexusPush
  if (typeof plugin?.setRingtone !== 'function') return false
  const preset = CALL_RINGTONES.find((item) => item.id === ringtoneId)
  try {
    await plugin.setRingtone({ ringtoneId, vibratePattern: preset?.vibratePattern })
    return true
  } catch {
    return false
  }
}
