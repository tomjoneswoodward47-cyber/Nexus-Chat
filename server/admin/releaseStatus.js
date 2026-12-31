import { dispatchWorkflow, githubRequest } from './deploy.js'

// Reached through /api/admin/maintenance (`action: 'release-status'`).
//
// Server-side counterpart to the in-app update checker (src/lib/appUpdate.js).
// It answers one operational question: is the repository's newest version
// actually published as a GitHub Release? The release pipeline is tag-driven, so
// a tag can exist without a matching Release when the workflow was skipped or
// failed. When the newest tag is ahead of the latest published Release — or no
// Release exists yet — the script dispatches the release workflow against that
// tag so the download channel catches up. Nothing happens when the two match.
//
// The version helpers are a small self-contained copy of the ones in
// src/lib/appUpdate.js, kept here so the server never imports the browser bundle
// (which reads `import.meta.env`).

const DEFAULT_RELEASE_WORKFLOW = 'release-apk.yml'
const TAG_PAGE_SIZE = 100
// A tag worth comparing: an optional "v" then a digit (1.2.3, v2.0.0-rc.1).
const VERSION_TAG = /^v?\d/

const trimmed = (value) => String(value ?? '').trim()

// Parse a semver-ish string into numeric parts plus an optional prerelease tag.
// Non-numeric segments degrade to 0 so a malformed tag never throws.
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

// A tag without a leading "v", for display and comparison.
function normalizeVersion(tag) {
  return trimmed(tag).replace(/^v/i, '')
}

// The newest stable (non-prerelease) version-like tag, or null. The release
// pipeline only publishes stable tags, so a prerelease is not an update target.
export function pickNewestTag(tags) {
  let best = null
  for (const tag of Array.isArray(tags) ? tags : []) {
    const name = trimmed(tag && tag.name)
    if (!VERSION_TAG.test(name)) continue
    const parsed = parseVersion(name)
    if (!parsed || parsed.prerelease) continue
    if (!best || isNewerVersion(name, best.name)) best = { name, version: normalizeVersion(name) }
  }
  return best
}

// GET /repos/{repo}/releases/latest — the newest published (non-draft,
// non-prerelease) Release. Returns null when none exists yet (HTTP 404) rather
// than throwing, so "no release published" is a normal result.
export async function fetchLatestRelease(github, { fetchImpl = fetch } = {}) {
  try {
    const payload = await githubRequest(github, '/releases/latest', { fetchImpl })
    const tag = trimmed(payload && payload.tag_name)
    if (!tag) return null
    return {
      tag,
      version: normalizeVersion(tag),
      name: trimmed(payload.name) || tag,
      htmlUrl: trimmed(payload.html_url),
      publishedAt: trimmed(payload.published_at || payload.created_at),
      prerelease: Boolean(payload.prerelease),
      draft: Boolean(payload.draft),
    }
  } catch (error) {
    if (Number(error && error.status) === 404) return null
    throw error
  }
}

// GET /repos/{repo}/tags — the repository's tags, newest first by Git ordering.
export async function fetchRepoTags(github, { fetchImpl = fetch, limit = TAG_PAGE_SIZE } = {}) {
  const payload = await githubRequest(github, '/tags', { query: { per_page: limit }, fetchImpl })
  return Array.isArray(payload) ? payload : []
}

// Compare the newest repository version with the latest published Release.
export async function checkAppRelease({ github, env = {}, fetchImpl = fetch } = {}) {
  const [published, tags] = await Promise.all([
    fetchLatestRelease(github, { fetchImpl }),
    fetchRepoTags(github, { fetchImpl }),
  ])
  const newest = pickNewestTag(tags)
  const updateAvailable = Boolean(
    newest && (!published || (!published.prerelease && isNewerVersion(newest.version, published.version))),
  )
  return {
    published,
    newest: newest ? { tag: newest.name, version: newest.version } : null,
    runningVersion: normalizeVersion(env.VITE_APP_VERSION),
    updateAvailable,
    upToDate: !updateAvailable,
  }
}

export function resolveReleaseWorkflow(env = {}) {
  return trimmed(env.GITHUB_RELEASE_WORKFLOW) || DEFAULT_RELEASE_WORKFLOW
}

// The next patch after a version (1.2.0 -> 1.2.1). Input that is not a
// version-like string yields an empty string so the caller can reject it.
export function nextPatchVersion(current) {
  if (!VERSION_TAG.test(trimmed(current))) return ''
  const parsed = parseVersion(current)
  if (!parsed) return ''
  const [major = 0, minor = 0, patch = 0] = parsed.numbers
  return `${major}.${minor}.${patch + 1}`
}

// The version to advance from: the HIGHEST of the newest repository tag, the
// latest published Release and the version embedded in this deployment. It is
// the maximum rather than the first available because the tags can lag behind
// the build — releasing "the next patch after the newest tag" then walks the
// app's version backwards and hands the updater an older build.
export function resolveNextAppVersion({ env = {}, newest = null, published = null } = {}) {
  const candidates = [
    trimmed(newest && newest.version),
    trimmed(published && published.version),
    normalizeVersion(env.VITE_APP_VERSION),
  ].filter((value) => value && VERSION_TAG.test(value))
  if (!candidates.length) return ''
  const base = candidates.reduce((best, value) => (isNewerVersion(value, best) ? value : best))
  return nextPatchVersion(base)
}

// Check the release channel and, when it is behind, re-run the release workflow
// against the newest tag so a matching Release is published. The dispatch is a
// no-op when the published Release already matches the newest version.
export async function updateAppRelease({ github, env = {}, fetchImpl = fetch } = {}) {
  const status = await checkAppRelease({ github, env, fetchImpl })
  const workflow = resolveReleaseWorkflow(env)
  if (!status.updateAvailable || !status.newest) {
    return { ...status, dispatched: false, workflow, ref: '' }
  }
  const ref = status.newest.tag
  await dispatchWorkflow({ ...github, workflow, ref }, { fetchImpl })
  return { ...status, dispatched: true, workflow, ref }
}

// Dispatch the release workflow to build the next version. The workflow runs the
// production web build, `npx cap sync android` (which copies dist into
// android/app/src/main/assets/public), and the signed Gradle build with the
// target version stamped into both the web bundle and the APK, then publishes
// the GitHub Release for the new tag so the version page and in-app updater pick
// it up. The version defaults to the next patch after the newest known version,
// or the operator may supply one explicitly.
export async function buildAppRelease({ github, env = {}, version = '', fetchImpl = fetch } = {}) {
  const status = await checkAppRelease({ github, env, fetchImpl })
  const requested = trimmed(version).replace(/^v/i, '')
  const target = requested
    || resolveNextAppVersion({ env, newest: status.newest, published: status.published })
  if (!/^\d+\.\d+\.\d+$/.test(target)) {
    const error = new Error('Enter a semantic version, such as 1.2.3, to build.')
    error.status = 400
    error.service = 'input'
    throw error
  }
  const workflow = resolveReleaseWorkflow(env)
  const ref = trimmed(github.ref) || 'main'
  await dispatchWorkflow({ ...github, workflow, ref }, { inputs: { version: target }, fetchImpl })
  return { ...status, version: target, workflow, ref, dispatched: true }
}
