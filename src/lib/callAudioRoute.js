const PLUGIN_NAME = 'CallAudioRoute'
// Device-level preference: the route the user last picked is reused as the
// starting state of the next call (voice or video) on this device.
const SPEAKER_PREFERENCE_KEY = 'nexus.call.speakerphone'
// The provider-owned <audio> element that carries the remote voice; browser
// output routing (setSinkId) is applied to it.
const AUDIO_ELEMENT_ID = 'nexus-remote-audio'
let cachedPlugin
let cachedCapacitor

function plugin() {
  const capacitor = globalThis.Capacitor
  if (!capacitor?.isNativePlatform?.() || !capacitor.isPluginAvailable?.(PLUGIN_NAME)) return null
  if (cachedPlugin && cachedCapacitor === capacitor) return cachedPlugin

  const existingPlugin = capacitor.Plugins?.[PLUGIN_NAME]
  if (existingPlugin) {
    cachedPlugin = existingPlugin
  } else if (typeof capacitor.registerPlugin === 'function') {
    cachedPlugin = capacitor.registerPlugin(PLUGIN_NAME)
  } else {
    return null
  }
  cachedCapacitor = capacitor
  return cachedPlugin || null
}

// Native (Capacitor) routing, present on the Android and iOS builds.
export function isNativeCallAudioRouteAvailable() {
  return typeof plugin()?.setSpeakerphone === 'function'
}

// Browser routing through the Audio Output Devices API. Supported by
// Chrome/Edge (desktop and Android); Safari/Firefox leave it undefined.
export function isWebCallAudioRouteAvailable() {
  return typeof globalThis.HTMLMediaElement?.prototype?.setSinkId === 'function'
}

// Routing is "available" when either route can be driven, so the same control
// is offered on native and web builds and only genuinely unsupported browsers
// fall back to a read-only "System default" indicator.
export function isCallAudioRouteAvailable() {
  return isNativeCallAudioRouteAvailable() || isWebCallAudioRouteAvailable()
}

export async function setCallSpeakerphone(enabled, active = true) {
  const audioRoute = plugin()
  if (typeof audioRoute?.setSpeakerphone !== 'function') {
    throw new Error('Speaker routing is not available on this device.')
  }
  await audioRoute.setSpeakerphone({ enabled: Boolean(enabled), active: Boolean(active) })
}

export function subscribeToCallAudioRoute(onRoute) {
  const audioRoute = plugin()
  if (typeof audioRoute?.addListener !== 'function') return () => {}
  let handle
  Promise.resolve(audioRoute.addListener('routeChanged', (route) => {
    if (typeof onRoute === 'function') onRoute(route || {})
  })).then((listener) => { handle = listener }).catch(() => {})
  return () => {
    try { handle?.remove?.() } catch { /* listener already detached */ }
  }
}

// Labels browsers use for the two call outputs. There is no stable device id for
// a phone's earpiece, so the requested route is matched against the enumerated
// outputs by label and falls back to the system default when nothing matches.
const ROUTE_DEVICE_MATCHERS = {
  loudspeaker: /speaker|loudspeaker|speakerphone/i,
  earpiece: /earpiece|receiver/i,
}

function audioOutputDevices(devices) {
  return (Array.isArray(devices) ? devices : []).filter((device) => device?.kind === 'audiooutput')
}

// Resolves the sink id and display label for a route. `matched` is false when no
// output device corresponds to the requested route (desktop, most browsers),
// which the UI surfaces as "System default".
export async function resolveCallAudioSink(enabled) {
  const mediaDevices = globalThis.navigator?.mediaDevices
  if (typeof mediaDevices?.enumerateDevices !== 'function') {
    return { matched: false, sinkId: '', label: 'System default' }
  }
  let devices = []
  try {
    devices = await mediaDevices.enumerateDevices()
  } catch {
    devices = []
  }
  const matcher = enabled ? ROUTE_DEVICE_MATCHERS.loudspeaker : ROUTE_DEVICE_MATCHERS.earpiece
  const match = audioOutputDevices(devices).find((device) => matcher.test(device.label || ''))
  if (!match) return { matched: false, sinkId: '', label: 'System default' }
  return { matched: true, sinkId: match.deviceId || '', label: enabled ? 'Loudspeaker' : 'Earpiece' }
}

function findAudioElement(audioElement) {
  return audioElement || globalThis.document?.getElementById?.(AUDIO_ELEMENT_ID) || null
}

// The route descriptor the UI renders so the active output device is explicit.
// `active` is the route actually in force; on browsers with no switchable output
// it stays false even though the user's preference still moves.
function routeDescriptor(mode, active, matched, label) {
  return { mode, active, matched, label }
}

// Applies a route to the live output. Native builds drive the plugin; browsers
// drive setSinkId on the shared remote-audio element. Never throws for an
// unsupported browser — it returns a "System default" descriptor instead.
export async function applyCallAudioRoute({ enabled, audioElement, active = true } = {}) {
  const next = Boolean(enabled)
  if (isNativeCallAudioRouteAvailable()) {
    await setCallSpeakerphone(next, active)
    return routeDescriptor('native', next, true, next ? 'Loudspeaker' : 'Earpiece')
  }
  if (isWebCallAudioRouteAvailable()) {
    const element = findAudioElement(audioElement)
    if (typeof element?.setSinkId !== 'function') {
      return routeDescriptor('web', false, false, 'System default')
    }
    const sink = await resolveCallAudioSink(next)
    try {
      await element.setSinkId(sink.sinkId)
    } catch {
      return routeDescriptor('web', false, false, 'System default')
    }
    return routeDescriptor('web', sink.matched ? next : false, sink.matched, sink.label)
  }
  return routeDescriptor('unsupported', false, false, 'System default')
}

// The descriptor to seed call state with before a route has been applied. The
// web case is optimistic: applyCallAudioRoute corrects it to "System default"
// when the browser exposes no matching output device.
export function describeCallAudioRoute(enabled = readCallSpeakerPreference()) {
  const next = Boolean(enabled)
  if (isNativeCallAudioRouteAvailable()) return routeDescriptor('native', next, true, next ? 'Loudspeaker' : 'Earpiece')
  if (isWebCallAudioRouteAvailable()) return routeDescriptor('web', next, true, next ? 'Loudspeaker' : 'Earpiece')
  return routeDescriptor('unsupported', false, false, 'System default')
}

// Restores the platform default once a call ends: the native plugin is reset and
// any browser sink selection is returned to the system default.
export async function resetCallAudioRoute({ audioElement } = {}) {
  const audioRoute = plugin()
  if (typeof audioRoute?.reset === 'function') await audioRoute.reset()
  if (isWebCallAudioRouteAvailable()) {
    const element = findAudioElement(audioElement)
    if (typeof element?.setSinkId === 'function') {
      try { await element.setSinkId('') } catch { /* element already gone */ }
    }
  }
}

// Persisted speaker routing preference. Read before a call is created so a new
// session starts on the route the user chose last time, and written whenever the
// route selection succeeds. Kept free of browser imports so it is unit testable.
export function readCallSpeakerPreference() {
  try {
    return globalThis.localStorage?.getItem(SPEAKER_PREFERENCE_KEY) === 'true'
  } catch {
    return false
  }
}

export function writeCallSpeakerPreference(enabled) {
  const value = Boolean(enabled)
  try {
    globalThis.localStorage?.setItem(SPEAKER_PREFERENCE_KEY, value ? 'true' : 'false')
  } catch {
    /* storage unavailable: the in-memory call state still reflects the choice */
  }
  return value
}
