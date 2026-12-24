import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  MAX_UPSTREAM_REDIRECTS,
  isSafeUpstreamUrl,
  isValidSha256,
  normalizeSha256,
  openUpstream,
  resolveRelease,
  sanitizeFilename,
  sanitizeReleaseNotes,
} from '../server/apkRelease.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

// ---- Fake HTTP plumbing ----------------------------------------------------

// A minimal fetch Response stand-in: enough for the code paths under test.
function response({ status = 200, location = null, body = '' } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name) => (String(name).toLowerCase() === 'location' ? location : null),
    },
    text: async () => body,
  }
}

function headerValue(headers, name) {
  const wanted = String(name).toLowerCase()
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === wanted) return value
  }
  return undefined
}

// A fake res for the Vercel handler shape (`setHeader` / `end`).
function fakeRes() {
  const headers = {}
  return {
    statusCode: 0,
    headers,
    body: '',
    setHeader(key, value) {
      headers[String(key).toLowerCase()] = value
    },
    end(chunk) {
      this.body = chunk || ''
    },
  }
}

// ---- (a) Redirect allowlist + cross-host credential stripping --------------

test('only HTTPS URLs on allowlisted GitHub hosts are safe redirect targets', () => {
  assert.equal(isSafeUpstreamUrl('https://github.com/o/r/releases/download/v1/a.apk'), true)
  assert.equal(isSafeUpstreamUrl('https://api.github.com/repos/o/r/releases/latest'), true)
  assert.equal(isSafeUpstreamUrl('https://objects.githubusercontent.com/signed/a'), true)
  assert.equal(isSafeUpstreamUrl('https://github-releases.githubusercontent.com/a'), true)
  // Plaintext is refused even on an allowlisted host.
  assert.equal(isSafeUpstreamUrl('http://github.com/o/r'), false)
  // Any other host is refused, however it is spelled.
  assert.equal(isSafeUpstreamUrl('https://evil.example.com/x'), false)
  assert.equal(isSafeUpstreamUrl('https://github.com.evil.example.com/x'), false)
  assert.equal(isSafeUpstreamUrl('https://notgithubusercontent.com/x'), false)
  assert.equal(isSafeUpstreamUrl('not a url'), false)
  assert.equal(isSafeUpstreamUrl(''), false)
})

test('openUpstream follows redirects manually and drops Authorization on a cross-host hop', async () => {
  assert.equal(MAX_UPSTREAM_REDIRECTS, 5)
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url, headers: options.headers, redirect: options.redirect })
    if (calls.length === 1) {
      return response({ status: 302, location: 'https://objects.githubusercontent.com/signed/apk' })
    }
    return response({ status: 200, body: 'apk-bytes' })
  }

  const opened = await openUpstream('https://github.com/o/r/releases/download/v1/a.apk', {
    headers: { Authorization: 'Bearer secret', 'User-Agent': 'nexus-chat-apk-proxy' },
    fetchImpl,
  })

  assert.equal(opened.error, undefined)
  assert.equal(opened.response.status, 200)
  assert.equal(calls.length, 2)
  // Every hop is issued with redirect: 'manual' so the Location can be checked.
  assert.equal(calls[0].redirect, 'manual')
  assert.equal(calls[1].redirect, 'manual')
  // The first hop still carries the token...
  assert.equal(headerValue(calls[0].headers, 'authorization'), 'Bearer secret')
  // ...but the cross-host hop to the CDN must not.
  assert.equal(headerValue(calls[1].headers, 'authorization'), undefined)
  assert.equal(headerValue(calls[1].headers, 'user-agent'), 'nexus-chat-apk-proxy')
})

test('openUpstream keeps Authorization across same-host hops', async () => {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ headers: options.headers })
    if (calls.length === 1) return response({ status: 307, location: 'https://github.com/o/r/again' })
    return response({ status: 200 })
  }
  await openUpstream('https://github.com/o/r/a.apk', {
    headers: { Authorization: 'Bearer secret' },
    fetchImpl,
  })
  assert.equal(headerValue(calls[1].headers, 'authorization'), 'Bearer secret')
})

test('openUpstream fails closed on an off-allowlist, plaintext or endless redirect', async () => {
  const blocked = await openUpstream('https://github.com/o/r/a.apk', {
    headers: {},
    fetchImpl: async () => response({ status: 302, location: 'https://s3.amazonaws.com/bucket/a.apk' }),
  })
  assert.equal(blocked.error, 'blocked-host')

  const plaintext = await openUpstream('https://github.com/o/r/a.apk', {
    fetchImpl: async () => response({ status: 302, location: 'http://objects.githubusercontent.com/a' }),
  })
  assert.equal(plaintext.error, 'blocked-host')

  const insecureStart = await openUpstream('http://github.com/o/r/a.apk', { fetchImpl: async () => response() })
  assert.equal(insecureStart.error, 'insecure-url')

  const noLocation = await openUpstream('https://github.com/o/r/a.apk', {
    fetchImpl: async () => response({ status: 302 }),
  })
  assert.equal(noLocation.error, 'bad-redirect')

  const loops = await openUpstream('https://github.com/o/r/a.apk', {
    fetchImpl: async () => response({ status: 302, location: 'https://github.com/o/r/again' }),
  })
  assert.equal(loops.error, 'too-many-redirects')
})

// ---- (b) SHA-256 header validation + filename sanitisation -----------------

test('SHA-256 values are validated before they can reach a header', () => {
  const digest = 'a'.repeat(64)
  assert.equal(isValidSha256(digest), true)
  assert.equal(isValidSha256(digest.toUpperCase()), true)
  assert.equal(isValidSha256('abc'), false)
  assert.equal(isValidSha256(`${digest}\r\nX-Injected: 1`), false)
  assert.equal(isValidSha256(''), false)
  assert.equal(isValidSha256(undefined), false)

  // normalize strips an optional "sha256:" prefix and lowercases a valid hash.
  assert.equal(normalizeSha256(`sha256:${digest.toUpperCase()}`), digest)
  assert.equal(normalizeSha256(digest), digest)
  assert.equal(normalizeSha256('z'.repeat(64)), '')
  assert.equal(normalizeSha256(''), '')
})

test('Content-Disposition filenames cannot inject CRLF or headers', () => {
  assert.equal(sanitizeFilename('nexus-chat-v1.0.0.apk'), 'nexus-chat-v1.0.0.apk')
  assert.equal(sanitizeFilename('app-gms-release.apk'), 'app-gms-release.apk')
  const injected = sanitizeFilename('evil.apk"\r\nX-Injected: 1')
  assert.doesNotMatch(injected, /[\r\n"]/)
  assert.match(injected, /\.apk$/)
  assert.equal(sanitizeFilename(''), 'nexus-chat.apk')
})

test('release notes are scrubbed of every URL, the generated changelog line, the repo id and the owner', () => {
  const body = [
    "## What's Changed",
    '* Fix the download flow by @contributor in https://github.com/tomjoneswoodward47-cyber/Nexus-Chat/pull/12',
    '* Polish the feed in [the PR](https://github.com/tomjoneswoodward47-cyber/Nexus-Chat/pull/13)',
    '',
    '**Full Changelog**: https://github.com/tomjoneswoodward47-cyber/Nexus-Chat/compare/v0.9.0...v1.0.0',
  ].join('\n')

  const cleaned = sanitizeReleaseNotes(body)
  assert.doesNotMatch(cleaned, /github/i)
  assert.doesNotMatch(cleaned, /tomjoneswoodward47-cyber/i)
  assert.doesNotMatch(cleaned, /Nexus-Chat/i)
  assert.doesNotMatch(cleaned, /https?:\/\//i)
  assert.doesNotMatch(cleaned, /full changelog/i)
  // The human-readable content survives; only the host detail is removed.
  assert.match(cleaned, /What's Changed/)
  assert.match(cleaned, /Fix the download flow by @contributor/)
  assert.match(cleaned, /Polish the feed in the PR/)
  assert.equal(sanitizeReleaseNotes(''), '')
  assert.equal(sanitizeReleaseNotes(undefined), '')
})

// ---- (c) no-release 404 shape + valid-release caching ----------------------

test('resolveRelease reports a missing release as a 404 record', async () => {
  const result = await resolveRelease('owner/repo', '', { fetchImpl: async () => response({ status: 404 }) })
  assert.equal(result.error, 'no-release')
  assert.equal(result.status, 404)
})

test('GET /api/apk/latest answers a deterministic no-release 404 without exposing the release host', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => response({ status: 404 })
  try {
    const { default: handler } = await import('../api/apk/[...path].js')
    const res = fakeRes()
    await handler({ method: 'GET', query: { path: ['latest'] }, headers: {} }, res)

    assert.equal(res.statusCode, 404)
    assert.match(res.headers['content-type'], /application\/json/)
    assert.match(res.headers['cache-control'], /public/)
    const payload = JSON.parse(res.body)
    assert.equal(payload.ok, false)
    assert.equal(payload.error, 'no-release')
    assert.equal(typeof payload.message, 'string')
    // The payload never carries the repository, owner or release-page URL.
    assert.equal(payload.releasesUrl, undefined)
    assert.equal(payload.repo, undefined)
    assert.doesNotMatch(res.body, /github/i)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('GET /api/apk/latest caches a valid release and exposes the stream URL', async () => {
  const originalFetch = globalThis.fetch
  const digest = 'b'.repeat(64)
  globalThis.fetch = async (url) => {
    assert.match(String(url), /\/releases\/latest$/)
    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => ({
        tag_name: 'v1.0.0',
        name: 'Nexus Chat v1.0.0',
        published_at: '2026-12-21T00:00:00Z',
        body: [
          "## What's Changed",
          '* Ship the release by @maintainer in https://github.com/o/r/pull/7',
          '',
          '**Full Changelog**: https://github.com/o/r/compare/v0.9.0...v1.0.0',
        ].join('\n'),
        prerelease: false,
        assets: [
          {
            name: 'nexus-chat-v1.0.0.apk',
            browser_download_url: 'https://github.com/o/r/releases/download/v1.0.0/nexus-chat-v1.0.0.apk',
            size: 123,
            digest: `sha256:${digest}`,
          },
          {
            name: 'nexus-chat-v1.0.0.apk.sha256',
            browser_download_url: 'https://github.com/o/r/releases/download/v1.0.0/nexus-chat-v1.0.0.apk.sha256',
          },
        ],
      }),
    }
  }
  try {
    const { default: handler } = await import('../api/apk/[...path].js')
    const res = fakeRes()
    await handler({ method: 'GET', query: { path: ['latest'] }, headers: {} }, res)

    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['cache-control'], 'public, s-maxage=300, stale-while-revalidate=600')
    const payload = JSON.parse(res.body)
    assert.equal(payload.ok, true)
    assert.equal(payload.version, '1.0.0')
    assert.equal(payload.sha256, digest)
    assert.match(payload.streamUrl, /^\/api\/apk\/stream\?tag=v1\.0\.0$/)
    assert.match(payload.apk.name, /\.apk$/)
    // The release notes keep their readable content but drop every host detail.
    assert.match(payload.notes, /What's Changed/)
    assert.doesNotMatch(payload.notes, /github/i)
    // The repository, owner, raw asset URL and release-page URL never reach the
    // browser payload — only the same-origin stream URL does.
    assert.equal(payload.repo, undefined)
    assert.equal(payload.releasesUrl, undefined)
    assert.equal(payload.apk.url, undefined)
    assert.doesNotMatch(res.body, /github/i)
  } finally {
    globalThis.fetch = originalFetch
  }
})

// ---- (d) Download machine cancel / error fallback states -------------------

test('the download machine revokes object URLs and keeps every recovery path reachable', () => {
  const machine = read('src/components/ApkDownloadMachine.jsx')

  // Cleanup: object URLs are revoked on reset/re-download and on unmount.
  assert.match(machine, /URL\.revokeObjectURL/)
  assert.match(machine, /revokeArtifact/)

  // Cancelled state offers an explicit recovery instead of a dead spinner.
  assert.match(machine, /Download cancelled/)
  assert.match(machine, /Start again/)

  // A Content-Length: 0 header or empty body is treated as a failure.
  assert.match(machine, /Content-Length/)
  assert.match(machine, /empty stream/)

  // The release is loaded and streamed only through the in-app proxy.
  assert.match(machine, /\/api\/apk\/latest/)
  assert.match(machine, /streamUrl/)
  assert.match(machine, /Retry/)

  // There is a single download option: no source picker, mirror list or GitHub
  // fallback, and no repository, owner or external URL is surfaced.
  assert.doesNotMatch(machine, /github/i)
  assert.doesNotMatch(machine, /sourceDropdown|mirrorList|releasesUrl|apkUrl|htmlUrl/)
  assert.doesNotMatch(machine, /Open GitHub Releases|Direct GitHub download/)
})
