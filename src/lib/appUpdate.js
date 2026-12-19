// Lightweight in-app update checker for the Android release channel.
//
// The Android app is the Capacitor shell around this web bundle, so "the app
// version" is whatever the release workflow baked into `VITE_APP_VERSION` —
// the same git tag that becomes the APK's `versionName`. The checker polls the
// repository's latest GitHub Release (the store-independent distribution
// channel) and compares that tag with the running version. Every failure mode
// (timeout, rate limit, offline, malformed payload) resolves to a plain result
// object rather than throwing, so the caller can degrade silently.

// `import.meta.env` is injected by Vite and is undefined under a plain Node
// import (the unit tests), so fall back to an empty object.
const env = import.meta.env || {}

const trimmed = (value) => String(value ?? '').trim()

// The public repo the release workflow publishes to. Overridable so a fork
// points the checker at its own releases without editing this file.
export const DEFAULT_REPO = 'tomjoneswoodward47-cyber/Nexus-Chat'
export const RELEASES_API = 'https://api.github.com'

export const UPDATE_TIMEOUT_MS = 8000
// How often the running app re-polls while it stays open. Releases are rare and
// the endpoint is rate-limited, so hours is plenty.
export const DEFAULT_POLL_INTERVAL_MS = 6 * 60 * 60 * 1000

const SKIP_STORAGE_KEY = 'nexus:app-update:skipped'
const REPO_ID_PATTERN = /^[\w.-]+\/[\w.-]+$/
const APK_PATTERN = /\.apk$/i
const CHECKSUM_PATTERN = /\.apk\.sha256$/i

export function resolveRepoId() {
  const value = trimmed(env.VITE_APP_REPO)
  return REPO_ID_PATTERN.test(value) ? value : DEFAULT_REPO
}

// The version of the running bundle, normalised without a leading "v".
export function currentAppVersion() {
  return trimmed(env.VITE_APP_VERSION).replace(/^v/i, '')
}

// Parse a semver-ish string into numeric parts plus an optional prerelease tag.
// Non-numeric segments degrade to 0 so "1.2.x" never throws.
export function parseVersion(input) {
  const text = trimmed(input).replace(/^v/i, '')
  if (!text) return null
  const [core, ...rest] = text.split('-')
  const numbers = core.split('.').map((part) => {
    const parsed = Number.parseInt(part, 10)
    return Number.isFinite(parsed) ? parsed : 0
  })
  if (!numbers.length) return null
  return { numbers, prerelease: rest.join('-') }
}

// Standard semver ordering: numeric segments first, then a release outranks a
// prerelease of the same core (1.0.0 > 1.0.0-beta).
export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (!a && !b) return 0
  if (!a) return -1
  if (!b) return 1
  const length = Math.max(a.numbers.length, b.numbers.length)
  for (let index = 0; index < length; index += 1) {
    const na = a.numbers[index] || 0
    const nb = b.numbers[index] || 0
    if (na !== nb) return na > nb ? 1 : -1
  }
  if (a.prerelease === b.prerelease) return 0
  if (!a.prerelease) return 1
  if (!b.prerelease) return -1
  return a.prerelease > b.prerelease ? 1 : -1
}

export function isNewerVersion(candidate, current) {
  return compareVersions(candidate, current) > 0
}

// The first asset whose name matches the pattern, or null.
export function findReleaseAsset(assets, pattern) {
  if (!Array.isArray(assets)) return null
  return (
    assets.find(
      (asset) =>
        asset &&
        typeof asset.browser_download_url === 'string' &&
        pattern.test(String(asset.name || asset.browser_download_url)),
    ) || null
  )
}

// Release bodies are Markdown changelogs; trim to a readable summary for a
// dialog. Headings are stripped so the text reads as sentences.
export function summarizeNotes(body, maxLength = 480) {
  const text = String(body || '')
    .replace(/\r/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .trim()
  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength).trimEnd()}…`
}

// GitHub returns asset digests as "sha256:<hex>" on newer releases; strip the
// algorithm prefix so callers work with the bare hash.
function digestOf(asset) {
  const digest = trimmed(asset && asset.digest)
  return digest.replace(/^sha256:/i, '')
}

// Normalise the GitHub Releases payload into the small shape the UI needs.
export function normalizeRelease(release) {
  if (!release || typeof release !== 'object') return null
  const tag = trimmed(release.tag_name || release.name)
  if (!tag) return null
  const assets = Array.isArray(release.assets) ? release.assets : []
  const apk = findReleaseAsset(assets, APK_PATTERN)
  const checksum = findReleaseAsset(assets, CHECKSUM_PATTERN)
  const version = parseVersion(tag) ? tag.replace(/^v/i, '') : tag
  return {
    tag,
    version,
    name: trimmed(release.name) || tag,
    notes: summarizeNotes(release.body),
    htmlUrl: trimmed(release.html_url),
    publishedAt: trimmed(release.published_at || release.created_at),
    prerelease: Boolean(release.prerelease),
    draft: Boolean(release.draft),
    apkUrl: apk ? apk.browser_download_url : '',
    apkName: apk ? trimmed(apk.name) : '',
    apkSize: apk && Number.isFinite(apk.size) ? apk.size : 0,
    apkDigest: apk ? digestOf(apk) : '',
    checksumUrl: checksum ? checksum.browser_download_url : '',
  }
}

// Fetch the latest published release. Never throws: every failure returns
// `{ ok: false, reason, message }` so the caller can stay quiet.
export async function fetchLatestRelease(options = {}) {
  const {
    repoId = resolveRepoId(),
    fetchImpl = globalThis.fetch,
    timeoutMs = UPDATE_TIMEOUT_MS,
    signal,
  } = options

  if (typeof fetchImpl !== 'function') {
    return { ok: false, reason: 'unsupported', message: 'Update checks are not supported on this device.' }
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null
  let timer = null
  let timedOut = false
  if (controller) {
    if (signal) {
      if (signal.aborted) controller.abort()
      else signal.addEventListener?.('abort', () => controller.abort(), { once: true })
    }
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
  }

  try {
    const response = await fetchImpl(`${RELEASES_API}/repos/${repoId}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller ? controller.signal : signal,
      cache: 'no-store',
    })

    if (response.status === 403 || response.status === 429) {
      const remaining = response.headers?.get?.('x-ratelimit-remaining')
      return {
        ok: false,
        reason: remaining === '0' ? 'rate-limited' : 'forbidden',
        message: 'The update service is busy right now. It will retry later.',
      }
    }
    if (response.status === 404) {
      return { ok: false, reason: 'no-releases', message: 'No published release was found.' }
    }
    if (!response.ok) {
      return { ok: false, reason: 'http-error', message: `The update check failed (HTTP ${response.status}).` }
    }

    const release = normalizeRelease(await response.json())
    if (!release || release.draft) {
      return { ok: false, reason: 'no-releases', message: 'No published release was found.' }
    }
    return { ok: true, release }
  } catch {
    if (timedOut) return { ok: false, reason: 'timeout', message: 'The update check timed out. It will retry later.' }
    return { ok: false, reason: 'offline', message: 'You appear to be offline. The update check will retry later.' }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// Fetch the published `.apk.sha256` sidecar when the API did not carry a digest.
export async function fetchChecksum(options = {}) {
  const {
    release,
    fetchImpl = globalThis.fetch,
    timeoutMs = UPDATE_TIMEOUT_MS,
  } = options
  if (release?.apkDigest) return release.apkDigest
  const url = release?.checksumUrl
  if (!url || typeof fetchImpl !== 'function') return ''

  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    const response = await fetchImpl(url, { signal: controller ? controller.signal : undefined, cache: 'no-store' })
    if (!response.ok) return ''
    const text = await response.text()
    const match = text.match(/\b([a-f0-9]{64})\b/i)
    return match ? match[1].toLowerCase() : ''
  } catch {
    return ''
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// Decide whether the latest release is an update over the running version.
export async function checkForUpdate(options = {}) {
  const { currentVersion = currentAppVersion(), ...fetchOptions } = options
  const result = await fetchLatestRelease(fetchOptions)
  if (!result.ok) return { updateAvailable: false, ...result }
  const { release } = result
  if (release.prerelease) return { updateAvailable: false, release, reason: 'prerelease' }
  if (!currentVersion) return { updateAvailable: false, release, reason: 'unknown-version' }
  return {
    updateAvailable: isNewerVersion(release.version, currentVersion),
    release,
    reason: 'ok',
    currentVersion,
  }
}

// "Skip this version" is remembered per device so a dismissed update is not
// raised again until a newer one is published.
export function readSkippedVersion() {
  if (typeof window === 'undefined' || !window.localStorage) return ''
  try {
    return window.localStorage.getItem(SKIP_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function writeSkippedVersion(version) {
  if (typeof window === 'undefined' || !window.localStorage) return false
  try {
    window.localStorage.setItem(SKIP_STORAGE_KEY, String(version || ''))
    return true
  } catch {
    return false
  }
}

export function clearSkippedVersion() {
  if (typeof window === 'undefined' || !window.localStorage) return false
  try {
    window.localStorage.removeItem(SKIP_STORAGE_KEY)
    return true
  } catch {
    return false
  }
}

export function isUpdateSkipped(version) {
  return Boolean(version) && readSkippedVersion() === String(version)
}
