import { readFromStorageQuick } from './settings-store.js'
import { readCallRingtoneId } from './callRingtones.js'
import { createRingtonePlayer } from './ringtonePlayer.js'
import { DEFAULT_RINGTONE_ID, getRingtonePreset } from './ringtones.manifest.ts'

let sharedContext = null

function getContext() {
  if (typeof window === 'undefined') return null
  const Context = window.AudioContext || window.webkitAudioContext
  if (!Context) return null
  if (!sharedContext || sharedContext.state === 'closed') {
    try { sharedContext = new Context() } catch { return null }
  }
  return sharedContext
}

// Outgoing-call ringback is the only synthesized tone left: there is no ringback
// file to drop in, and it is not a ringtone preset. Everything a caller hears
// for the incoming ringer comes from the dropped-in `.mp3`/`.wav` files.
function burst(context, destination, frequencies, duration, volume) {
  const now = context.currentTime
  const gain = context.createGain()
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.025)
  gain.gain.setValueAtTime(volume, now + Math.max(0.05, duration - 0.08))
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
  gain.connect(destination)

  const oscillators = frequencies.map((frequency) => {
    const oscillator = context.createOscillator()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(frequency, now)
    oscillator.connect(gain)
    oscillator.start(now)
    oscillator.stop(now + duration + 0.03)
    return oscillator
  })
  return () => {
    oscillators.forEach((oscillator) => {
      try { oscillator.stop() } catch { /* already stopped */ }
    })
  }
}

export function createCallToneController({ volume = 0.22 } = {}) {
  const player = createRingtonePlayer({ volume })
  let ringbackTimer = null
  let ringbackActive = false
  let ringerActive = false
  let stopNodes = new Set()

  const stopRingback = () => {
    ringbackActive = false
    if (ringbackTimer) clearInterval(ringbackTimer)
    ringbackTimer = null
    stopNodes.forEach((stop) => stop())
    stopNodes.clear()
  }

  const startRingbackPattern = async () => {
    const context = getContext()
    if (!context) return false
    try {
      if (context.state === 'suspended') await context.resume()
    } catch {
      return false
    }
    const destination = context.createGain()
    destination.gain.value = 1
    destination.connect(context.destination)

    const play = () => {
      if (!ringbackActive) return
      const stop = burst(context, destination, [440, 480], 1.8, Math.max(0, Math.min(1, volume)))
      stopNodes.add(stop)
    }
    play()
    ringbackTimer = setInterval(play, 4000)
    return true
  }

  const stopRinger = (callId) => {
    const stopped = player.stopAlert(callId)
    if (stopped) ringerActive = false
    return stopped
  }

  return {
    startRingback() {
      if (ringbackActive) return true
      stopRinger()
      ringbackActive = true
      return startRingbackPattern()
    },
    stopRingback,
    startRinger(callId) {
      if (ringerActive) return true
      stopRingback()
      ringerActive = true
      if (globalThis.Capacitor?.isNativePlatform?.()) {
        return true
      }
      // Resolve the selected preset to its own file; missing audio is silent
      // (no beep substitute) but the call still vibrates with the paired pattern.
      const preset = getRingtonePreset(readCallRingtoneId()) || getRingtonePreset(DEFAULT_RINGTONE_ID)
      const soundOn = readFromStorageQuick('notificationSound', true) !== false
      void player.play({
        id: preset?.id,
        paths: preset?.paths,
        loop: true,
        callId,
        audio: soundOn,
        vibrate: true,
        vibratePattern: preset?.vibratePattern,
      })
      return true
    },
    stopRinger,
    stopAll() {
      stopRingback()
      stopRinger()
    },
  }
}
