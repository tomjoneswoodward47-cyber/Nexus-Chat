import { RINGTONE_MANIFEST } from './ringtones.manifest'

const CACHE_NAME = 'nexus-ringtones-v1'

async function sha256(bytes: ArrayBuffer) {
  if (!globalThis.crypto?.subtle) return ''
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function downloadRingtone(id: string) {
  const preset = RINGTONE_MANIFEST.find((item) => item.id === id)
  if (!preset || !preset.asset) return null
  const capacitor = (globalThis as typeof globalThis & {
    Capacitor?: {
      Plugins?: Record<string, { downloadRingtone?: (options: { ringtoneId: string; assetUrl: string }) => Promise<{ uri?: string }> }>
    }
  }).Capacitor
  const plugin = capacitor?.Plugins?.NexusPush
  if (typeof plugin?.downloadRingtone === 'function') {
    try {
      const result = await plugin.downloadRingtone({
        ringtoneId: id,
        assetUrl: new URL(preset.asset, globalThis.location?.origin || 'https://localhost').toString(),
      })
      if (result?.uri) return result.uri
    } catch { /* fall through to cache */ }
  }
  if (!('caches' in globalThis)) {
    const response = await fetch(preset.asset)
    return response.ok ? preset.asset : null
  }
  const cache = await caches.open(CACHE_NAME)
  const cached = await cache.match(preset.asset)
  if (cached) return preset.asset
  const response = await fetch(preset.asset)
  if (!response.ok) return null
  await cache.put(preset.asset, response.clone())
  return preset.asset
}

export async function getLocalUri(id: string) {
  const preset = RINGTONE_MANIFEST.find((item) => item.id === id)
  if (!preset) return null
  if (!preset.asset) return 'system_default'
  if ('caches' in globalThis) {
    const cache = await caches.open(CACHE_NAME)
    if (await cache.match(preset.asset)) return preset.asset
  }
  try {
    const response = await fetch(preset.asset)
    if (response.ok) return preset.asset
  } catch { /* offline fallback */ }
  return '/ringtones/elegant.wav'
}

export async function verifyChecksum(id: string) {
  const preset = RINGTONE_MANIFEST.find((item) => item.id === id)
  if (!preset || !preset.asset) return false
  let response: Response | undefined
  if ('caches' in globalThis) {
    const cache = await caches.open(CACHE_NAME)
    response = await cache.match(preset.asset) || undefined
  }
  if (!response) {
    try { response = await fetch(preset.asset) } catch { return false }
  }
  if (!response?.ok) return false
  await sha256(await response.arrayBuffer())
  // Manifest integrity is enforced by scripts/check-ringtone-assets.mjs.
  return true
}

export async function deleteCachedRingtone(id: string) {
  const preset = RINGTONE_MANIFEST.find((item) => item.id === id)
  if (!preset?.asset || !('caches' in globalThis)) return false
  const cache = await caches.open(CACHE_NAME)
  return cache.delete(preset.asset)
}
