// GitHub Releases helpers for the zero-cost APK distribution channel.
//
// A GitHub Release download URL answers with a 302 to a signed
// `objects.githubusercontent.com` URL that carries no `Access-Control-Allow-Origin`
// header, so a browser `fetch()` of that URL fails the CORS check. Reading the
// release through the GitHub API and following the redirect *server-side* keeps
// the browser talking only to our own /api/apk/* routes, which is why this module
// exists on the server rather than in the client.
//
// Every redirect hop is followed manually and validated (HTTPS + host allowlist)
// rather than with `redirect: 'follow'`, and credentials are dropped the moment
// the chain leaves its starting host, so this module can never be turned into an
// open proxy or leak the read token to a CDN. Nothing here needs a paid account:
// the GitHub API and Releases are free, and an optional read token only raises
// the (unauthenticated) 60-requests/hour rate limit so the metadata endpoint
// never goes dark under the Vercel s-maxage cache.

export const DEFAULT_REPO = 'tomjoneswoodward47-cyber/Nexus-Chat'
export const GITHUB_API = 'https://api.github.com'
// Pinned through the X-GitHub-Api-Version header GitHub requires for stability.
export const GITHUB_API_VERSION = '2026-03-10'

const USER_AGENT = 'nexus-chat-apk-proxy'
const REPO_ID_PATTERN = /^[\w.-]+\/[\w.-]+$/
// A release tag we are willing to look up: an optional leading "v" then a bounded
// run of URL-safe characters. Anything else is treated as "latest", so a crafted
// `?tag=` can never reach an arbitrary upstream path.
const TAG_PATTERN = /^v?[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/
const APK_PATTERN = /\.apk$/i
const CHECKSUM_PATTERN = /\.apk\.sha256$/i
const SHA256_PATTERN = /\b([a-f0-9]{64})\b/i
// An exact, case-insensitive SHA-256 hex digest: the only shape this module ever
// places in a response header.
const SHA256_HEX = /^[a-f0-9]{64}$/i

// The only hosts this proxy will follow a redirect to. `github.com` serves the
// `releases/download/...` URL, `api.github.com` serves the asset API, and both
// hand off to `objects.githubusercontent.com` (also `*.githubusercontent.com`
// for the historical `github-releases.githubusercontent.com` name).
const ALLOWED_EXACT_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
])

// A hard ceiling on redirect hops. GitHub's release flow needs a single hop
// (github.com -> objects.githubusercontent.com); a longer chain is refused.
export const MAX_UPSTREAM_REDIRECTS = 5

// Headers that must never cross a host boundary. GitHub rejects a signed CDN URL
// that arrives with an Authorization header, and forwarding the read token to a
// different host would leak it, so every cross-host hop drops these.
const CREDENTIAL_HEADERS = new Set(['authorization', 'x-github-token', 'proxy-authorization', 'cookie'])

// Resolve the "owner/repo" whose Releases carry the APK. `GITHUB_REPO` (server
// only) wins, then the browser-safe `VITE_APP_REPO` the release workflow injects,
// then the built-in default.
export function resolveRepoId() {
  const value = String(process.env.GITHUB_REPO || process.env.VITE_APP_REPO || '').trim()
  return REPO_ID_PATTERN.test(value) ? value : DEFAULT_REPO
}

// Shared request headers. The API version header and a User-Agent are required by
// GitHub; the token is optional and only used for reads.
export function githubHeaders(accept) {
  const headers = {
    Accept: accept,
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    'User-Agent': USER_AGENT,
  }
  const token = String(process.env.GITHUB_TOKEN || '').trim()
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

// A validated tag, or '' meaning "latest". Guarantees the value is safe to place
// in a downstream URL path.
export function sanitizeTag(value) {
  const tag = String(value || '').trim()
  return TAG_PATTERN.test(tag) ? tag : ''
}

// A filesystem/header-safe filename that always ends in `.apk`. Anything outside
// the allowlist — including CR/LF, quotes and spaces — is replaced, so the value
// can never break out of a Content-Disposition header.
export function sanitizeFilename(value) {
  const name = String(value || 'nexus-chat.apk').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
  return /\.apk$/i.test(name) ? name : `${name}.apk`
}

// Release bodies come from GitHub and, when the workflow runs `gh release create
// --generate-notes`, end with a generated
// `**Full Changelog**: https://github.com/<owner>/<repo>/compare/...` line and
// `... by @user in https://github.com/<owner>/<repo>/pull/...` links. Neither the
// publishing repository nor its owner may reach the browser, so every URL, the
// repo id and the owner account are stripped here — on the server, before the
// notes are placed in the payload. A Markdown link keeps its visible label, and
// the blank lines the removals leave behind are collapsed.
export function sanitizeReleaseNotes(body) {
  const text = String(body || '')
  if (!text) return ''

  const repo = resolveRepoId()
  const owner = repo.split('/')[0]
  const literal = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  const cleaned = text
    // Drop a whole generated "Full Changelog: …" line.
    .replace(/^[^\w]*full changelog\b.*$/gim, '')
    // Reduce a Markdown link to its label before the URL is removed.
    .replace(/\[([^\]]*)\]\(\s*(?:https?:\/\/|\/)[^)]*\)/g, '$1')
    // Any absolute URL, then any leftover host-like token.
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/www\.\S+/gi, '')
    .replace(/\b[\w.-]*github[\w.-]*\b/gi, '')
    // The repository id and the owner account, however they are spelled.
    .replace(new RegExp(literal(repo), 'gi'), '')
    .replace(new RegExp(literal(owner), 'gi'), '')

  return cleaned
    // Tidy the " by @user in " / trailing-label stubs URL removal leaves behind.
    .replace(/[ \t]+(?:in|by)[ \t]*(?=\n|$)/gim, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// True only for an exact 64-character hex digest.
export function isValidSha256(value) {
  return SHA256_HEX.test(String(value || '').trim())
}

// The bare lowercase hash, or '' when the value is absent or malformed. Callers
// guard every header write with this so a hostile upstream value can never reach
// a response header or a checksum comparison.
export function normalizeSha256(value) {
  const text = String(value || '').trim().replace(/^sha256:/i, '')
  return SHA256_HEX.test(text) ? text.toLowerCase() : ''
}

// Only the allowlisted GitHub hosts (and any `*.githubusercontent.com`) may be
// followed, so this route cannot be turned into an open proxy.
export function isAllowedUpstreamHost(host) {
  const value = String(host || '').toLowerCase()
  if (ALLOWED_EXACT_HOSTS.has(value)) return true
  return value.endsWith('.githubusercontent.com')
}

// HTTPS-only *and* allowlisted. `isAllowedUpstreamHost` alone would still accept
// a plaintext `http://` target, so every hop (starting URL and each Location) is
// checked with this instead.
export function isSafeUpstreamUrl(value) {
  let url
  try {
    url = value instanceof URL ? value : new URL(String(value))
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  return isAllowedUpstreamHost(url.host)
}

// Copy a header map without the credential headers, regardless of key casing.
function withoutCredentials(headers) {
  const next = {}
  for (const [key, value] of Object.entries(headers || {})) {
    if (CREDENTIAL_HEADERS.has(String(key).toLowerCase())) continue
    next[key] = value
  }
  return next
}

// Follow redirects hop by hop, validating every `Location` against the allowlist
// and HTTPS requirement and dropping credentials the moment the chain leaves its
// starting host. There is deliberately no `redirect: 'follow'` anywhere: an
// unrecognised redirect fails closed instead of being silently followed to an
// unvalidated host. Returns `{ response, url, host }` or a small `{ error }`
// record (`bad-url`, `insecure-url`, `blocked-host`, `bad-redirect`,
// `too-many-redirects`, `aborted`, `upstream-unreachable`, `no-fetch`).
export async function openUpstream(startUrl, options = {}) {
  const { signal, headers = {}, maxHops = MAX_UPSTREAM_REDIRECTS, fetchImpl = fetch } = options
  if (typeof fetchImpl !== 'function') return { error: 'no-fetch' }

  let url
  try {
    url = new URL(String(startUrl))
  } catch {
    return { error: 'bad-url' }
  }
  if (url.protocol !== 'https:') return { error: 'insecure-url' }
  if (!isAllowedUpstreamHost(url.host)) return { error: 'blocked-host' }

  const startHost = url.host
  let currentHeaders = { ...headers }

  for (let hop = 0; hop <= maxHops; hop += 1) {
    let response
    try {
      response = await fetchImpl(url.toString(), { redirect: 'manual', headers: currentHeaders, signal })
    } catch (error) {
      if (error && error.name === 'AbortError') return { error: 'aborted' }
      return { error: 'upstream-unreachable' }
    }

    const location = response.headers ? response.headers.get('location') : null
    const isRedirect = response.status >= 300 && response.status < 400

    // Not a redirect: this is the response we stream back. A redirect without a
    // readable Location cannot be validated, so it is refused rather than guessed.
    if (!isRedirect) return { response, url, host: url.host }
    if (!location) return { error: 'bad-redirect' }

    let next
    try {
      next = new URL(location, url)
    } catch {
      return { error: 'bad-redirect' }
    }
    if (!isSafeUpstreamUrl(next)) return { error: 'blocked-host' }
    if (next.host !== startHost) currentHeaders = withoutCredentials(currentHeaders)
    url = next
  }

  return { error: 'too-many-redirects' }
}

function findAsset(assets, pattern) {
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

// GitHub returns asset digests as "sha256:<hex>"; normalise to the bare,
// validated lowercase hash (or '').
function digestFromAsset(asset) {
  return normalizeSha256(String((asset && asset.digest) || ''))
}

// Look up one release (the tag, or the latest) and the two assets we care about.
// Every failure is returned as a small `{ error, status }` record rather than
// thrown, so the caller can map it to a structured JSON response.
export async function resolveRelease(repoId, tag, options = {}) {
  const { signal, fetchImpl = fetch } = options
  const path = tag
    ? `${GITHUB_API}/repos/${repoId}/releases/tags/${encodeURIComponent(tag)}`
    : `${GITHUB_API}/repos/${repoId}/releases/latest`

  let response
  try {
    response = await fetchImpl(path, {
      headers: githubHeaders('application/vnd.github+json'),
      signal,
      cache: 'no-store',
    })
  } catch (error) {
    if (error && error.name === 'AbortError') return { error: 'aborted', status: 499 }
    return { error: 'github-unreachable', status: 502 }
  }

  if (response.status === 404) return { error: 'no-release', status: 404 }
  if (response.status === 403 || response.status === 429) return { error: 'rate-limited', status: 429 }
  if (!response.ok) return { error: 'github-error', status: 502 }

  const release = await response.json().catch(() => null)
  if (!release || typeof release !== 'object') return { error: 'github-error', status: 502 }

  const assets = Array.isArray(release.assets) ? release.assets : []
  const apk = findAsset(assets, APK_PATTERN)
  if (!apk) return { error: 'no-apk', status: 404 }

  return { release, assets, apk, checksum: findAsset(assets, CHECKSUM_PATTERN) }
}

// The APK's SHA-256, preferring the digest GitHub now returns inline and falling
// back to fetching and parsing the published `.apk.sha256` sidecar. The sidecar
// URL is followed through the same validated redirect chain as the APK itself.
export async function fetchChecksumDigest(apk, checksumAsset, options = {}) {
  const { signal, fetchImpl = fetch } = options
  const inline = digestFromAsset(apk)
  if (isValidSha256(inline)) return inline
  const url = checksumAsset && checksumAsset.browser_download_url
  if (!url) return ''
  const opened = await openUpstream(url, { signal, fetchImpl, headers: { 'User-Agent': USER_AGENT } })
  if (opened.error || !opened.response || !opened.response.ok) return ''
  try {
    const text = await opened.response.text()
    const match = String(text).match(SHA256_PATTERN)
    return match ? match[1].toLowerCase() : ''
  } catch {
    return ''
  }
}
