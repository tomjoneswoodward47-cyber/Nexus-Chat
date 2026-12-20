import test from 'node:test'
import assert from 'node:assert/strict'
import { SIDELOAD_STEPS, listDownloadChannels } from '../src/lib/downloadMirrors.js'

// `downloadMirrors.js` reads `import.meta.env`, which is undefined under a plain
// Node import (the tests), so the optional mirrors resolve to empty and the
// android channel set is just the always-present official website.

test('Android always offers the official website first', () => {
  const ids = listDownloadChannels({ platform: 'android' }).map((channel) => channel.id)
  assert.ok(ids.includes('website'))
  assert.equal(ids[0], 'website')
})

test('iOS exposes only a configured App Store channel', () => {
  // With no VITE_APP_STORE_URL set, there is nothing to offer.
  assert.deepEqual(listDownloadChannels({ platform: 'ios' }), [])
})

test('every listed channel resolves to a real target', () => {
  for (const channel of listDownloadChannels({ platform: 'android' })) {
    assert.ok(channel.id && channel.label && channel.description, `channel ${channel.id} is missing copy`)
    assert.match(channel.url, /^https?:\/\/\S+$/i, `channel ${channel.id} has an invalid url`)
  }
})

test('the sideloading steps are non-empty strings', () => {
  assert.ok(SIDELOAD_STEPS.length >= 3)
  for (const step of SIDELOAD_STEPS) {
    assert.equal(typeof step, 'string')
    assert.ok(step.trim().length > 0)
  }
})
