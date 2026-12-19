import {
  DEFAULT_RINGTONE_PATHS,
  DEFAULT_VIBRATE_PATTERN,
  getRingtonePreset,
  ringtonePaths,
} from './ringtones.manifest.ts'
import { startCallVibration, stopCallVibration } from './callHaptics.js'

// Shared ringtone player used by both the Settings preview and the live
// incoming-call alert. It resolves each preset to its own `.mp3` file first,
// then `.wav`, then the `/ringtones/default.*` fallback. Nothing here
// synthesizes a substitute tone: when no file resolves yet, playback simply
// stays silent (calls still show the UI and keep vibrating).

// Paths that resolved to real audio are remembered so a live call does not
// re-probe the network every time. Negative results are never cached, so a file
// dropped into the folder becomes playable on the next attempt with no reload.
const availablePaths = new Set()

/** Clears the resolved-path cache so the next lookup re-checks the folder. */
export function resetRingtoneAvailability() {
  availablePaths.clear()
}

function isAudioResponse(response) {
  if (!response?.ok) return false
  const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase()
  // An SPA host answers an unknown path with the HTML shell and HTTP 200; treat
  // that (and any explicit HTML) as "file not uploaded yet".
  if (contentType.includes('text/html')) return false
  return true
}

/** HEAD-style probe that reports whether a single ringtone path holds audio. */
export async function isRingtoneAvailable(path) {
  if (availablePaths.has(path)) return true
  try {
    const response = await fetch(path, {
      method: 'GET',
      headers: { Range: 'bytes=0-1' },
      cache: 'no-store',
    })
    if (!isAudioResponse(response)) return false
    availablePaths.add(path)
    return true
  } catch {
    return false
  }
}

/** Returns the first candidate path that is present, or `null` when none are. */
export async function resolveRingtonePath(paths) {
  const candidates = Array.isArray(paths) ? paths : []
  for (const path of candidates) {
    if (await isRingtoneAvailable(path)) return path
  }
  return null
}

/** True when either the `.mp3` or `.wav` file for this preset is uploaded. */
export async function isPresetAvailable(id) {
  const preset = getRingtonePreset(id)
  return Boolean(await resolveRingtonePath(preset?.paths || ringtonePaths(id)))
}

/**
 * Creates the audio + haptics controller.
 *
 * `play({ ... })` starts the resolved file (looping by default) and, when
 * `vibrate` is set, the matching rhythmic vibration. `stopAlert(callId)` is the
 * single idempotent teardown: it stops audio and vibration together and ignores
 * stale call ids so a superseded call cannot silence the active one.
 */
export function createRingtonePlayer({ volume = 0.22 } = {}) {
  let ringerAudio = null
  let currentPath = null
  let activeCallId = null
  let vibrating = false
  let generation = 0

  const clampVolume = () => Math.max(0, Math.min(1, volume))

  function disposeAudio() {
    const player = ringerAudio
    ringerAudio = null
    currentPath = null
    if (!player) return
    try { player.pause() } catch { /* already stopped */ }
    try { player.currentTime = 0 } catch { /* not seekable */ }
    try { player.removeAttribute('src') } catch { /* ignore */ }
    try { player.load() } catch { /* ignore */ }
  }

  /** Stops audio and vibration immediately (idempotent). */
  function stop() {
    generation += 1
    disposeAudio()
    if (vibrating) {
      vibrating = false
      void stopCallVibration()
    }
  }

  /**
   * Starts playback for a preset. Resolves its own path first, then the shared
   * `/ringtones/default.*` file. Missing audio is not an error: it fails
   * silently while any requested vibration keeps running.
   */
  async function play({
    id,
    paths,
    loop = true,
    callId = null,
    audio = true,
    vibrate = false,
    vibratePattern,
    onEnded,
  } = {}) {
    stop()
    activeCallId = callId
    const token = generation

    if (vibrate) {
      vibrating = true
      void startCallVibration(vibratePattern || DEFAULT_VIBRATE_PATTERN)
    }
    if (!audio) return null

    const preset = id ? getRingtonePreset(id) : undefined
    const candidates = paths || preset?.paths || (id ? ringtonePaths(id) : [])
    let resolved = await resolveRingtonePath(candidates)
    if (!resolved) resolved = await resolveRingtonePath(DEFAULT_RINGTONE_PATHS)
    if (token !== generation) return null // superseded by a newer play/stop
    if (!resolved) return null

    try {
      const player = new Audio(resolved)
      player.loop = loop
      player.volume = clampVolume()
      if (typeof onEnded === 'function') {
        player.addEventListener('ended', () => {
          if (token === generation) onEnded(resolved)
        })
      }
      ringerAudio = player
      currentPath = resolved
      await player.play()
      return resolved
    } catch {
      disposeAudio()
      return null
    }
  }

  function stopAlert(callId) {
    if (callId && activeCallId && activeCallId !== callId) return false
    activeCallId = null
    stop()
    return true
  }

  return {
    play,
    stop,
    stopAlert,
    get currentPath() { return currentPath },
  }
}
