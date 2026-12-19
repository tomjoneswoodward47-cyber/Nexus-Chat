import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GITHUB_RELEASES_URL,
  GITHUB_REPO,
  SIDELOAD_STEPS,
  listDownloadChannels,
  obtainiumLink,
} from '../src/lib/downloadMirrors.js'

// `downloadMirrors.js` reads `import.meta.env`, which is undefined under a plain
// Node import (the tests), so the optional mirrors resolve to empty and the
// android channel set is the always-present GitHub Release + Obtainium pair.

test('the repo id and release URL are well formed', () => {
  assert.match(GITHUB_REPO, /^[\w.-]+\/[\w.-]+$/)
  assert.equal(GITHUB_RELEASES_URL, `https://github.com/${GITHUB_REPO}/releases/latest`)
})

test('the Obtainium link opens the repo through the app scheme', () => {
  assert.equal(obtainiumLink(), `obtainium://add/https://github.com/${GITHUB_REPO}`)
})

test('Android always offers GitHub Releases and Obtainium', () => {
  const ids = listDownloadChannels({ platform: 'android' }).map((channel) => channel.id)
  assert.ok(ids.includes('github'))
  assert.ok(ids.includes('obtainium'))
  // GitHub Releases always comes first; Obtainium always closes the list.
  assert.equal(ids[0], 'github')
  assert.equal(ids[ids.length - 1], 'obtainium')
})

test('iOS exposes only a configured App Store channel', () => {
  // With no VITE_APP_STORE_URL set, there is nothing to offer.
  assert.deepEqual(listDownloadChannels({ platform: 'ios' }), [])
})

test('every listed channel resolves to a real target', () => {
  for (const channel of listDownloadChannels({ platform: 'android' })) {
    assert.ok(channel.id && channel.label && channel.description, `channel ${channel.id} is missing copy`)
    assert.match(channel.url, /^(?:https?:\/\/|obtainium:\/\/)\S+$/i, `channel ${channel.id} has an invalid url`)
  }
})

test('the sideloading steps are non-empty strings', () => {
  assert.ok(SIDELOAD_STEPS.length >= 3)
  for (const step of SIDELOAD_STEPS) {
    assert.equal(typeof step, 'string')
    assert.ok(step.trim().length > 0)
  }
})
