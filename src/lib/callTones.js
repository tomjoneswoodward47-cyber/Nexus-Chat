import { readFromStorageQuick } from './settings-store.js'
import { startCallVibration, stopCallVibration } from './callHaptics.js'
import { CALL_RINGTONES, readCallRingtoneId } from './callRingtones.js'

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
  let ringbackTimer = null
  let ringerTimer = null
  let ringbackActive = false
  let ringerActive = false
  let stopNodes = new Set()
  let ringerAudio = null

  const stopRingback = () => {
    ringbackActive = false
    if (ringbackTimer) clearInterval(ringbackTimer)
    ringbackTimer = null
    stopNodes.forEach((stop) => stop())
    stopNodes.clear()
  }

  const stopRinger = () => {
    ringerActive = false
    if (ringerTimer) clearInterval(ringerTimer)
    ringerTimer = null
    stopNodes.forEach((stop) => stop())
    stopNodes.clear()
    if (ringerAudio) {
      try { ringerAudio.pause(); ringerAudio.currentTime = 0 } catch { /* already stopped */ }
      ringerAudio = null
    }
    stopCallVibration()
  }

  const stopAll = () => {
    stopRingback()
    stopRinger()
  }

  const startPattern = async (kind) => {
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

    const ringback = kind === 'ringback'
    const play = () => {
      if (ringback ? !ringbackActive : !ringerActive) return
      const stop = burst(context, destination,
        ringback ? [440, 480] : [480, 620],
        ringback ? 1.8 : 1.0,
        Math.max(0, Math.min(1, volume)),
      )
      stopNodes.add(stop)
    }
    play()
    const timer = setInterval(play, ringback ? 4000 : 3000)
    if (ringback) ringbackTimer = timer
    else ringerTimer = timer
    return true
  }

  return {
    startRingback() {
      if (ringbackActive) return true
      stopRinger()
      ringbackActive = true
      return startPattern('ringback')
    },
    stopRingback,
    startRinger() {
      if (ringerActive) return true
      stopRingback()
      ringerActive = true
      if (globalThis.Capacitor?.isNativePlatform?.()) {
        return true
      }
      startCallVibration()
      if (readFromStorageQuick('notificationSound', true) === false) return true
      const ringtoneId = readCallRingtoneId()
      const preset = CALL_RINGTONES.find((item) => item.id === ringtoneId) || CALL_RINGTONES[1]
      try {
        ringerAudio = new Audio(preset.asset)
        ringerAudio.loop = true
        ringerAudio.volume = Math.max(0, Math.min(1, volume))
        void ringerAudio.play().catch(() => {})
        return true
      } catch {
        return false
      }
    },
    stopRinger,
    stopAll,
  }
}
