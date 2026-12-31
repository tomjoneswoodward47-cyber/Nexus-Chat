// GET /api/apk/latest — release metadata for the web download machine.
//
// Reads the repository's latest (or `?tag=vX.Y.Z`) release through the
// server-side GitHub API and returns the small shape the /download page needs:
// the version, publish date, release notes, the signed `.apk` asset and its
// published SHA-256. The GitHub API allows only 60 unauthenticated requests per
// hour, so the response is cached at the edge with s-maxage and the browser never
// calls GitHub directly.
//
// The payload deliberately carries no repository, owner or release-page URL: the
// only way to obtain the file is the same-origin `streamUrl`, so the publishing
// pipeline is never exposed to the client. Errors are always structured JSON
// (`{ ok:false, error, message }`).
import { fetchChecksumDigest, resolveRelease, resolveRepoId, sanitizeReleaseNotes, sanitizeTag } from '../apkRelease.js'

// Keeps a hung GitHub connection from holding the function open.
const META_TIMEOUT_MS = 8000

function sendJson(res, status, body, cacheControl) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', cacheControl)
  res.end(JSON.stringify(body))
}

function errorBody(error, message) {
  return { ok: false, error, message }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Vary', 'Accept-Encoding')
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    return sendJson(res, 405, errorBody('method-not-allowed', 'Use GET.'), 'no-store')
  }

  const repo = resolveRepoId()
  const tag = sanitizeTag(req.query && req.query.tag)

  const controller = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(META_TIMEOUT_MS) : undefined

  const result = await resolveRelease(repo, tag, { signal: controller })

  if (result.error) {
    const messages = {
      'no-release': 'No published release was found for this repository.',
      'no-apk': 'The latest release has no APK asset attached yet.',
      'rate-limited': 'The release service is rate limited right now. Try again shortly.',
      'github-unreachable': 'The release service could not be reached.',
      'github-error': 'The release service returned an unexpected response.',
      aborted: 'The release lookup timed out.',
    }
    // A rate limit or outage is transient, so let the edge retry soon; a missing
    // asset is a stable answer and may be cached a little longer.
    const cache = result.error === 'rate-limited' || result.error === 'github-unreachable' ? 'public, s-maxage=30' : 'public, s-maxage=120'
    return sendJson(res, result.status || 502, errorBody(result.error, messages[result.error] || 'The release could not be read.'), cache)
  }

  const { release, apk, checksum } = result
  const releaseTag = String(release.tag_name || tag || '')
  const sha256 = await fetchChecksumDigest(apk, checksum, { signal: controller })

  const payload = {
    ok: true,
    tag: releaseTag,
    version: releaseTag.replace(/^v/i, ''),
    name: String(release.name || releaseTag || 'Nexus Chat'),
    publishedAt: String(release.published_at || release.created_at || ''),
    // The body is scrubbed of every URL, the repo id and the owner so the
    // publishing host can never appear in the browser payload's release notes.
    notes: sanitizeReleaseNotes(release.body),
    prerelease: Boolean(release.prerelease),
    apk: {
      name: String(apk.name || ''),
      size: Number.isFinite(apk.size) ? apk.size : 0,
    },
    sha256,
    streamUrl: `/api/apk/stream${releaseTag ? `?tag=${encodeURIComponent(releaseTag)}` : ''}`,
  }

  // A HEAD probe only needs the headers to prove the endpoint is live.
  if (req.method === 'HEAD') {
    res.statusCode = 200
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120')
    return res.end()
  }

  // Kept short so a just-published release shows on the version page within a
  // minute of the upload; it still shields GitHub's rate limit from passive
  // hits, and the client's explicit version check additionally busts the cache.
  return sendJson(res, 200, payload, 'public, s-maxage=60, stale-while-revalidate=120')
}
