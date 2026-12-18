export const CALL_RINGTONES = [
  { id: 'electronic_dance', name: 'Electronic Dance', asset: '/ringtones/electronic_dance.wav' },
  { id: 'elegant', name: 'Elegant', asset: '/ringtones/elegant.wav' },
  { id: 'fixed_telephone', name: 'Fixed Telephone', asset: '/ringtones/fixed_telephone.wav' },
  { id: 'interstellar', name: 'Interstellar', asset: '/ringtones/interstellar.wav' },
  { id: 'kalimba', name: 'Kalimba', asset: '/ringtones/kalimba.wav' },
  { id: 'ukulele', name: 'Ukulele', asset: '/ringtones/ukulele.wav' },
  { id: 'vigorous', name: 'Vigorous', asset: '/ringtones/vigorous.wav' },
  { id: 'praise', name: 'Praise', asset: '/ringtones/praise.wav' },
  { id: 'opening', name: 'Opening', asset: '/ringtones/opening.wav' },
  { id: 'beacon', name: 'Beacon', asset: '/ringtones/beacon.wav' },
  { id: 'by_the_seaside', name: 'By the Seaside', asset: '/ringtones/by_the_seaside.wav' },
  { id: 'silk', name: 'Silk', asset: '/ringtones/silk.wav' },
  { id: 'harp', name: 'Harp', asset: '/ringtones/harp.wav' },
  { id: 'piano_riff', name: 'Piano Riff', asset: '/ringtones/piano_riff.wav' },
]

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
  try {
    await plugin.setRingtone({ ringtoneId })
    return true
  } catch {
    return false
  }
}
