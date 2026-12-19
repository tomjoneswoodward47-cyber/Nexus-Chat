import { DEFAULT_RINGTONE_PATHS, getRingtonePreset, ringtonePaths } from './ringtones.manifest'
import { resolveRingtonePath } from './ringtonePlayer.js'

const CACHE_NAME = 'nexus-ringtones-v1'

type NexusPushPlugin = {
  downloadRingtone?: (options: { ringtoneId: string; assetUrl: string }) => Promise<{ uri?: string }>
}

function nativePlugin(): NexusPushPlugin | undefined {
  const capacitor = (globalThis as typeof globalThis & {
    Capacitor?: { Plugins?: Record<string, NexusPushPlugin> }
  }).Capacitor
  return capacitor?.Plugins?.NexusPush
}

/**
 * Resolves the uploaded file for a preset (`.mp3` first, then `.wav`, then the
 * shared `default.*` file) and caches it for offline/native playback.
 *
 * Returns the resolved URL, or `null` when no file has been uploaded yet — in
 * which case there is nothing to download and no error is raised.
 */
export async function downloadRingtone(id: string) {
  const preset = getRingtonePreset(id)
  const url = (await resolveRingtonePath(preset?.paths || ringtonePaths(id)))
    || (await resolveRingtonePath(DEFAULT_RINGTONE_PATHS))
  if (!url) return null

  const plugin = nativePlugin()
  if (typeof plugin?.downloadRingtone === 'function') {
    try {
      const result = await plugin.downloadRingtone({
        ringtoneId: id,
        assetUrl: new URL(url, globalThis.location?.origin || 'https://localhost').toString(),
      })
      if (result?.uri) return result.uri
    } catch { /* fall through to the web cache */ }
  }

  if (!('caches' in globalThis)) return url
  const cache = await caches.open(CACHE_NAME)
  if (await cache.match(url)) return url
  const response = await fetch(url)
  if (!response.ok) return null
  await cache.put(url, response.clone())
  return url
}
