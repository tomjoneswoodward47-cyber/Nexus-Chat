// GET /api/apk/stream — streaming proxy for the signed release APK.
//
// GitHub's `browser_download_url` answers with a 302 to a signed
// `objects.githubusercontent.com` URL that sends no CORS headers, so the browser
// cannot fetch it directly. This route follows that redirect on the server and
// pipes the upstream body straight into the response, so:
//
//   * The download works from the browser despite the missing CORS headers.
//   * The body is streamed, never buffered in memory. Vercel caps a non-streamed
//     Function response at 4.5 MB, but a streamed response bypasses that cap, so
//     an APK larger than the cap still downloads.
//
// Security: the URL to fetch always comes from the GitHub API (never from the
// query string), the starting host must be github.com, and every redirect hop is
// validated (HTTPS + allowlist) by `openUpstream` — a hop to any other host, or a
// plaintext target, fails closed, so this route cannot be abused as an open
// proxy. The client's AbortController aborts the upstream request too, and the
// version/hash headers are re-validated here before they are written.
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  normalizeSha256,
  openUpstream,
  releasesPageUrl,
  resolveRelease,
  resolveRepoId,
  sanitizeFilename,
  sanitizeTag,
} from '../../server/apkRelease.js'

// Hobby allows a longer function once a duration is declared; a slow client on a
// large APK streams within this window. Past it the client falls back to the
// direct GitHub download the UI offers on error.
export const config = { maxDuration: 60 }

const USER_AGENT = 'nexus-chat-apk-proxy'

function sendError(res, status, message, releasesUrl) {
  if (res.headersSent) {
    try {
      res.destroy()
    } catch {
      /* socket already gone */
    }
    return undefined
  }
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify({ ok: false, error: message, message, releasesUrl: releasesUrl || releasesPageUrl() }))
  return undefined
}

// A header-safe token: only the characters a version string can legitimately
// contain survive, so an upstream value can never inject a newline or header.
function sanitizeHeaderToken(value) {
  return String(value || '').replace(/[^0-9A-Za-z._-]/g, '')
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, X-Apk-Version, X-Apk-Sha256')

  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
    return res.end()
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD, OPTIONS')
    return sendError(res, 405, 'Use GET to download the package.')
  }

  const repo = resolveRepoId()
  const releasesUrl = releasesPageUrl(repo)
  const tag = sanitizeTag(req.query && req.query.tag)

  // Abort the upstream request as soon as the client goes away, so a cancelled
  // download does not keep pulling bytes from GitHub.
  const controller = new AbortController()
  const onClose = () => controller.abort()
  req.on('close', onClose)

  try {
    const release = await resolveRelease(repo, tag, { signal: controller.signal })
    if (release.error) {
      if (release.error === 'no-release' || release.error === 'no-apk') {
        return sendError(res, release.status || 404, 'No downloadable APK was found for this release.', releasesUrl)
      }
      if (release.error === 'rate-limited') {
        return sendError(res, 429, 'The release service is rate limited right now.', releasesUrl)
      }
      if (release.error === 'aborted') return undefined
      return sendError(res, 502, 'The release could not be read.', releasesUrl)
    }

    const { apk } = release
    const version = sanitizeHeaderToken(String((release.release && release.release.tag_name) || tag || '').replace(/^v/i, ''))
    // Only a well-formed 64-character hex digest is ever written to a header.
    const sha256 = normalizeSha256((apk && apk.digest) || '')

    const opened = await openUpstream(String(apk.browser_download_url || ''), {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/octet-stream' },
    })
    if (opened.error || !opened.response) {
      return sendError(res, 502, 'The package could not be fetched from the release host.', releasesUrl)
    }

    const upstream = opened.response
    if (!upstream.ok || !upstream.body) {
      return sendError(res, 502, 'The release host returned an unexpected response.', releasesUrl)
    }

    const length = upstream.headers.get('content-length')
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/vnd.android.package-archive')
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(apk.name)}"`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    // Range requests are deliberately not honoured: the response is always the
    // full, verifiable file with one consistent Content-Length, and advertising
    // `Accept-Ranges: none` stops a client from attempting a resumable download
    // this proxy cannot serve.
    res.setHeader('Accept-Ranges', 'none')
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600')
    if (length) res.setHeader('Content-Length', length)
    if (version) res.setHeader('X-Apk-Version', version)
    if (sha256) res.setHeader('X-Apk-Sha256', sha256)

    // HEAD is a metadata probe: answer with the headers only.
    if (req.method === 'HEAD') return res.end()

    // Stream straight through — no arrayBuffer(), so the APK never sits in RAM.
    // A pipeline error after the headers are sent is handled by tearing the
    // socket down rather than writing a second response.
    await pipeline(Readable.fromWeb(upstream.body), res)
    return undefined
  } catch (error) {
    if (controller.signal.aborted) {
      try {
        res.destroy()
      } catch {
        /* the socket is already closed */
      }
      return undefined
    }
    return sendError(res, 502, 'The download could not be streamed.', releasesUrl)
  } finally {
    req.off('close', onClose)
  }
}
