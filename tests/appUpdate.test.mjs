import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  RELEASE_ENDPOINT,
  checkForUpdate,
  compareVersions,
  currentAppVersion,
  fetchChecksum,
  fetchLatestRelease,
  isNewerVersion,
  isUpdateSkipped,
  normalizeRelease,
  parseVersion,
  readSkippedVersion,
  summarizeNotes,
  writeSkippedVersion,
  clearSkippedVersion,
} from '../src/lib/appUpdate.js'

// The module reads `import.meta.env` at load, which is undefined under a plain
// Node import, so the tests exercise the defaults and drive the network layer
// with an injected `fetchImpl`. The browser only ever talks to this project's
// own `/api/apk/latest` endpoint — never the release host — so the payload the
// tests feed back is the endpoint's small, host-free shape.

function response({ status = 200, body = {}, headers = {}, text } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (key) => headers[String(key).toLowerCase()] ?? null },
    json: async () => body,
    text: async () => (typeof text === 'string' ? text : JSON.stringify(body)),
  }
}

const API_RELEASE = {
  ok: true,
  tag: 'v1.2.0',
  version: '1.2.0',
  name: 'Nexus Chat 1.2.0',
  publishedAt: '2026-01-02T03:04:05Z',
  notes: '## Highlights\n- Faster chat\n- Bug fixes',
  prerelease: false,
  apk: { name: 'nexus-chat-v1.2.0.apk', size: 1234 },
  sha256: 'a'.repeat(64),
  streamUrl: '/api/apk/stream?tag=v1.2.0',
}

test('parseVersion normalises a leading v and splits a prerelease', () => {
  assert.deepEqual(parseVersion('v1.2.3'), { numbers: [1, 2, 3], prerelease: '' })
  assert.deepEqual(parseVersion('1.0.0-beta.1'), { numbers: [1, 0, 0], prerelease: 'beta.1' })
  // A non-numeric segment degrades to 0 rather than throwing.
  assert.deepEqual(parseVersion('1.x'), { numbers: [1, 0], prerelease: '' })
  assert.equal(parseVersion(''), null)
  assert.equal(parseVersion(undefined), null)
})

test('compareVersions orders by number then prefers the release over a prerelease', () => {
  assert.equal(Math.sign(compareVersions('1.2.0', '1.1.9')), 1)
  assert.equal(Math.sign(compareVersions('1.0.0', '1.0.0')), 0)
  assert.equal(Math.sign(compareVersions('1.0.0', '1.0.1')), -1)
  // A release outranks a prerelease of the same core (1.0.0 > 1.0.0-beta).
  assert.equal(Math.sign(compareVersions('1.0.0', '1.0.0-beta')), 1)
})

test('isNewerVersion reflects the comparison', () => {
  assert.equal(isNewerVersion('1.2.0', '1.1.0'), true)
  assert.equal(isNewerVersion('1.1.0', '1.2.0'), false)
  assert.equal(isNewerVersion('1.2.0', '1.2.0'), false)
})

test('summarizeNotes strips Markdown headings and truncates long bodies', () => {
  assert.equal(summarizeNotes('## Hi\n- a'), 'Hi\n- a')
  const long = summarizeNotes('x'.repeat(600))
  assert.equal(long.length, 481)
  assert.ok(long.endsWith('…'))
})

test('normalizeRelease reshapes the in-app payload and drops every host detail', () => {
  const release = normalizeRelease(API_RELEASE)
  assert.equal(release.version, '1.2.0')
  assert.equal(release.tag, 'v1.2.0')
  assert.equal(release.name, 'Nexus Chat 1.2.0')
  assert.equal(release.apkName, 'nexus-chat-v1.2.0.apk')
  assert.equal(release.apkSize, 1234)
  assert.equal(release.apkDigest, 'a'.repeat(64))
  assert.equal(release.streamUrl, '/api/apk/stream?tag=v1.2.0')

  // There is intentionally no repository, owner or external URL in the shape.
  assert.equal(release.repo, undefined)
  assert.equal(release.htmlUrl, undefined)
  assert.equal(release.apkUrl, undefined)
  assert.equal(release.checksumUrl, undefined)

  assert.equal(normalizeRelease(null), null)
  assert.equal(normalizeRelease({ ok: false, error: 'no-release' }), null)
  assert.equal(normalizeRelease({ ok: true }), null)
})

test('currentAppVersion falls back to a safe default', () => {
  assert.equal(typeof currentAppVersion(), 'string')
})

test('the build always bakes a real version so the app never reports Unknown', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  // The fallback version is the package version, so it must be real semver and
  // not the old 0.0.0 placeholder that read as "Unknown" on the App version page.
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.notEqual(pkg.version, '0.0.0')

  // vite.config.js resolves VITE_APP_VERSION, falling back to that package
  // version when the release workflow has not baked a tag in.
  const config = fs.readFileSync(path.join(root, 'vite.config.js'), 'utf8')
  assert.match(config, /readFileSync\(new URL\("\.\/package\.json"/)
  assert.match(config, /String\(pick\("VITE_APP_VERSION"\)\)\.trim\(\) \|\| APP_VERSION_FALLBACK/)
})

test('fetchLatestRelease reads the in-app endpoint and normalises the release', async () => {
  const seen = []
  const result = await fetchLatestRelease({
    fetchImpl: async (url) => {
      seen.push(url)
      return response({ body: API_RELEASE })
    },
  })
  assert.equal(result.ok, true)
  assert.equal(result.release.version, '1.2.0')
  assert.equal(seen.length, 1)
  // The check appends a cache-buster so a just-published release is never masked
  // by the endpoint's edge cache.
  assert.ok(seen[0].startsWith(RELEASE_ENDPOINT))
  assert.match(seen[0], /[?&]t=\d+/)
})

test('fetchLatestRelease maps busy, missing and error statuses', async () => {
  const busy = await fetchLatestRelease({ fetchImpl: async () => response({ status: 429 }) })
  assert.equal(busy.ok, false)
  assert.equal(busy.reason, 'rate-limited')

  const missing = await fetchLatestRelease({ fetchImpl: async () => response({ status: 404 }) })
  assert.equal(missing.reason, 'no-releases')

  const forbidden = await fetchLatestRelease({ fetchImpl: async () => response({ status: 403 }) })
  assert.equal(forbidden.reason, 'http-error')

  const broken = await fetchLatestRelease({ fetchImpl: async () => response({ status: 500 }) })
  assert.equal(broken.reason, 'http-error')
})

test('fetchLatestRelease surfaces a structured error payload', async () => {
  const result = await fetchLatestRelease({
    fetchImpl: async () => response({ body: { ok: false, error: 'no-release', message: 'Nothing published.' } }),
  })
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'no-release')
  assert.equal(result.message, 'Nothing published.')
})

test('fetchLatestRelease never throws: offline, timeout and unsupported resolve', async () => {
  const offline = await fetchLatestRelease({
    fetchImpl: async () => {
      throw new Error('network down')
    },
  })
  assert.equal(offline.ok, false)
  assert.equal(offline.reason, 'offline')

  const timeout = await fetchLatestRelease({
    fetchImpl: (_url, options) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')))
      }),
    timeoutMs: 5,
  })
  assert.equal(timeout.reason, 'timeout')

  const unsupported = await fetchLatestRelease({ fetchImpl: null })
  assert.equal(unsupported.reason, 'unsupported')
})

test('fetchChecksum returns the digest carried by the normalised release', async () => {
  const release = normalizeRelease(API_RELEASE)
  assert.equal(await fetchChecksum({ release }), 'a'.repeat(64))
  assert.equal(await fetchChecksum({ release: { ...release, apkDigest: '' } }), '')
  assert.equal(await fetchChecksum({ release: null }), '')
})

test('checkForUpdate reports an update only for a newer stable version', async () => {
  const fetchImpl = async () => response({ body: API_RELEASE })

  const newer = await checkForUpdate({ currentVersion: '1.0.0', fetchImpl })
  assert.equal(newer.updateAvailable, true)
  assert.equal(newer.reason, 'ok')

  const same = await checkForUpdate({ currentVersion: '1.2.0', fetchImpl })
  assert.equal(same.updateAvailable, false)

  const unknown = await checkForUpdate({ currentVersion: '', fetchImpl })
  assert.equal(unknown.reason, 'unknown-version')

  const prerelease = await checkForUpdate({
    currentVersion: '1.0.0',
    fetchImpl: async () => response({ body: { ...API_RELEASE, prerelease: true } }),
  })
  assert.equal(prerelease.updateAvailable, false)
  assert.equal(prerelease.reason, 'prerelease')
})

test('the skipped version is remembered per device', () => {
  const store = new Map()
  const window = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  }
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { value: window, writable: true, configurable: true })
  try {
    assert.equal(readSkippedVersion(), '')
    assert.equal(isUpdateSkipped('1.2.0'), false)
    assert.equal(writeSkippedVersion('1.2.0'), true)
    assert.equal(readSkippedVersion(), '1.2.0')
    assert.equal(isUpdateSkipped('1.2.0'), true)
    assert.equal(isUpdateSkipped('1.3.0'), false)
    assert.equal(clearSkippedVersion(), true)
    assert.equal(isUpdateSkipped('1.2.0'), false)
  } finally {
    if (saved) Object.defineProperty(globalThis, 'window', saved)
    else delete globalThis.window
  }
})
