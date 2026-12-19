import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_REPO,
  compareVersions,
  currentAppVersion,
  fetchChecksum,
  fetchLatestRelease,
  findReleaseAsset,
  isNewerVersion,
  isUpdateSkipped,
  normalizeRelease,
  parseVersion,
  readSkippedVersion,
  resolveRepoId,
  summarizeNotes,
  writeSkippedVersion,
  clearSkippedVersion,
} from '../src/lib/appUpdate.js'

// The module reads `import.meta.env` at load, which is undefined under a plain
// Node import, so the tests exercise the defaults and drive the network layer
// with an injected `fetchImpl`.

function response({ status = 200, body = {}, headers = {}, text } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (key) => headers[String(key).toLowerCase()] ?? null },
    json: async () => body,
    text: async () => (typeof text === 'string' ? text : JSON.stringify(body)),
  }
}

const RELEASE = {
  tag_name: 'v1.2.0',
  name: 'Nexus Chat 1.2.0',
  body: '## Highlights\n- Faster chat\n- Bug fixes',
  html_url: 'https://github.com/acme/app/releases/tag/v1.2.0',
  published_at: '2026-01-02T03:04:05Z',
  prerelease: false,
  draft: false,
  assets: [
    {
      name: 'nexus-chat-v1.2.0.apk',
      browser_download_url: 'https://github.com/acme/app/releases/download/v1.2.0/nexus-chat-v1.2.0.apk',
      size: 1234,
      digest: 'sha256:' + 'a'.repeat(64),
    },
    {
      name: 'nexus-chat-v1.2.0.apk.sha256',
      browser_download_url: 'https://github.com/acme/app/releases/download/v1.2.0/nexus-chat-v1.2.0.apk.sha256',
    },
  ],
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

test('findReleaseAsset matches by name pattern and rejects a miss', () => {
  const assets = [{ name: 'app-release.apk', browser_download_url: 'https://x/app-release.apk' }]
  assert.equal(findReleaseAsset(assets, /\.apk$/).name, 'app-release.apk')
  assert.equal(findReleaseAsset(assets, /\.aab$/), null)
  assert.equal(findReleaseAsset(null, /\.apk$/), null)
})

test('normalizeRelease picks the apk and checksum assets and strips the digest prefix', () => {
  const release = normalizeRelease(RELEASE)
  assert.equal(release.version, '1.2.0')
  assert.equal(release.tag, 'v1.2.0')
  assert.equal(release.apkName, 'nexus-chat-v1.2.0.apk')
  assert.equal(release.apkDigest, 'a'.repeat(64))
  assert.ok(release.checksumUrl.endsWith('.apk.sha256'))
  assert.equal(release.prerelease, false)
  assert.equal(normalizeRelease(null), null)
  assert.equal(normalizeRelease({ assets: [] }), null)
})

test('resolveRepoId and currentAppVersion fall back to safe defaults', () => {
  assert.equal(resolveRepoId(), DEFAULT_REPO)
  assert.equal(typeof currentAppVersion(), 'string')
})

test('fetchLatestRelease normalises a successful response', async () => {
  const result = await fetchLatestRelease({ repoId: 'acme/app', fetchImpl: async () => response({ body: RELEASE }) })
  assert.equal(result.ok, true)
  assert.equal(result.release.version, '1.2.0')
})

test('fetchLatestRelease maps rate limit, forbidden, missing and error statuses', async () => {
  const rate = await fetchLatestRelease({
    fetchImpl: async () => response({ status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
  })
  assert.equal(rate.ok, false)
  assert.equal(rate.reason, 'rate-limited')

  const forbidden = await fetchLatestRelease({ fetchImpl: async () => response({ status: 403 }) })
  assert.equal(forbidden.reason, 'forbidden')

  const missing = await fetchLatestRelease({ fetchImpl: async () => response({ status: 404 }) })
  assert.equal(missing.reason, 'no-releases')

  const broken = await fetchLatestRelease({ fetchImpl: async () => response({ status: 500 }) })
  assert.equal(broken.reason, 'http-error')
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

test('a draft-only payload is reported as no-releases', async () => {
  const result = await fetchLatestRelease({
    fetchImpl: async () => response({ body: { ...RELEASE, draft: true } }),
  })
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'no-releases')
})

test('fetchChecksum prefers the asset digest and otherwise parses the sidecar', async () => {
  const release = normalizeRelease(RELEASE)
  assert.equal(await fetchChecksum({ release }), 'a'.repeat(64))

  const noDigest = { ...release, apkDigest: '' }
  const checksum = await fetchChecksum({
    release: noDigest,
    fetchImpl: async () => response({ text: `${'b'.repeat(64)}  nexus-chat.apk\n` }),
  })
  assert.equal(checksum, 'b'.repeat(64))

  const missing = await fetchChecksum({ release: { ...release, apkDigest: '', checksumUrl: '' } })
  assert.equal(missing, '')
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
