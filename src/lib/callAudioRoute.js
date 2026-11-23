const PLUGIN_NAME = 'CallAudioRoute'

function plugin() {
  return globalThis.Capacitor?.Plugins?.[PLUGIN_NAME] || null
}

export function isCallAudioRouteAvailable() {
  return typeof plugin()?.setSpeakerphone === 'function'
}

export async function setCallSpeakerphone(enabled) {
  const audioRoute = plugin()
  if (typeof audioRoute?.setSpeakerphone !== 'function') {
    throw new Error('Speaker routing is not available on this device.')
  }
  await audioRoute.setSpeakerphone({ enabled: Boolean(enabled) })
}

export async function resetCallAudioRoute() {
  const audioRoute = plugin()
  if (typeof audioRoute?.reset === 'function') await audioRoute.reset()
}
