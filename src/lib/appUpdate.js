// Lightweight in-app update checker for the Android release channel.
//
// The Android app is the Capacitor shell around this web bundle, so "the app
// version" is whatever the release workflow baked into `VITE_APP_VERSION`. The
// checker asks this project's own `/api/apk/latest` endpoint — which reads the
// release server-side — and compares the published tag with the running version.
// The browser never talks to the release host directly, so no repository,
// owner or pipeline URL is ever exposed to the client. Every failure mode
// (timeout, rate limit, offline, malformed payload) resolves to a plain result
// object rather than throwing, so the caller can degrade silently.

// `import.meta.env` is injected by Vite and is undefined under a plain Node
// import (the unit tests), so fall back to an empty object.
const env = import.meta.env || {}

const trimmed = (value) => String(value ?? '').trim()

// The same-origin endpoint that returns the release metadata (version, size,
// notes, SHA-256 and a stream URL). The server resolves the release source, so
// the client never learns — or talks to — the publishing host.
export const RELEASE_ENDPOINT = '/api/apk/latest'

// The endpoint is edge-cached (s-maxage) so a release published moments ago can
// be masked for several minutes, which read as "the version never updates". The
// explicit version check appends a cache-buster so it always reflects the
// just-published release; the short server cache still shields GitHub's rate
// limit from passive download-page hits.
function freshReleaseUrl() {
  return `${RELEASE_ENDPOINT}?t=${Date.now()}`
}

export const UPDATE_TIMEOUT_MS = 8000
// How often the running app re-polls while it stays open. Releases are rare and
// the endpoint is rate-limited, so hours is plenty.
export const DEFAULT_POLL_INTERVAL_MS = 6 * 60 * 60 * 1000

const SKIP_STORAGE_KEY = 'nexus:app-update:skipped'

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

// Normalise the `/api/apk/latest` payload into the small shape the UI needs.
// The endpoint already resolves the signing details, so this only reshapes them;
// there is intentionally no repository, owner or external URL in the result.
export function normalizeRelease(payload) {
  if (!payload || typeof payload !== 'object' || payload.ok === false) return null
  const tag = trimmed(payload.tag || payload.version)
  if (!tag) return null
  const apk = payload.apk && typeof payload.apk === 'object' ? payload.apk : {}
  return {
    tag,
    version: trimmed(payload.version) || tag.replace(/^v/i, ''),
    name: trimmed(payload.name) || tag,
    notes: summarizeNotes(payload.notes),
    publishedAt: trimmed(payload.publishedAt),
    prerelease: Boolean(payload.prerelease),
    apkName: trimmed(apk.name),
    apkSize: Number.isFinite(apk.size) ? apk.size : 0,
    apkDigest: trimmed(payload.sha256),
    streamUrl: trimmed(payload.streamUrl),
  }
}

// Fetch the latest published release from the in-app endpoint. Never throws:
// every failure returns `{ ok: false, reason, message }` so the caller can stay
// quiet.
export async function fetchLatestRelease(options = {}) {
  const { fetchImpl = globalThis.fetch, timeoutMs = UPDATE_TIMEOUT_MS, signal } = options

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
    const response = await fetchImpl(freshReleaseUrl(), {
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : signal,
      cache: 'no-store',
    })

    if (response.status === 429) {
      return { ok: false, reason: 'rate-limited', message: 'The update service is busy right now. It will retry later.' }
    }
    if (response.status === 404) {
      return { ok: false, reason: 'no-releases', message: 'No published release was found.' }
    }
    if (!response.ok) {
      return { ok: false, reason: 'http-error', message: `The update check failed (HTTP ${response.status}).` }
    }

    const data = await response.json().catch(() => null)
    if (!data || data.ok === false) {
      return {
        ok: false,
        reason: trimmed(data && data.error) || 'no-releases',
        message: trimmed(data && data.message) || 'No published release was found.',
      }
    }

    const release = normalizeRelease(data)
    if (!release) {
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

// The published SHA-256 for a release. The endpoint resolves it server-side and
// carries it inline, so there is nothing extra to fetch here.
export async function fetchChecksum({ release } = {}) {
  return trimmed(release && release.apkDigest)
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
