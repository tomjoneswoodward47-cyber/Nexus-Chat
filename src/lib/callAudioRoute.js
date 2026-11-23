const PLUGIN_NAME = 'CallAudioRoute'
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
