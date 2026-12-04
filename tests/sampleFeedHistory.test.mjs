import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SAMPLE_HISTORY_KEY,
  readSampleHistory,
  writeSampleHistory,
  loadSampleHistory,
  appendSamplePost,
} from '../src/lib/sampleFeedHistory.js'
import { SAMPLE_FEED_COUNT, createSamplePost } from '../src/data/sampleFeeds.js'

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0)

// Minimal in-memory stand-in for window.localStorage.
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
  }
}

test('a fresh load seeds the four-post baseline', () => {
  const history = loadSampleHistory({ now: NOW, seed: 42 }, fakeStorage())
  assert.equal(history.length, SAMPLE_FEED_COUNT)
})

test('sample history is append-only: appends grow the list and keep every post', () => {
  const base = loadSampleHistory({ now: NOW, seed: 42 }, fakeStorage())
  const next = appendSamplePost(base, { now: NOW + 60000, seed: 43 })
  assert.equal(next.length, base.length + 1)
  for (const entry of base) assert.ok(next.some((post) => post.id === entry.id), `lost ${entry.id}`)

  const times = next.map((post) => new Date(post.createdAt).getTime())
  assert.deepEqual(times, [...times].sort((a, b) => b - a), 'newest first')
})

test('appending repeatedly never drops or duplicates a post', () => {
  let history = loadSampleHistory({ now: NOW, seed: 1 }, fakeStorage())
  for (let i = 1; i <= 25; i += 1) {
    history = appendSamplePost(history, { now: NOW + i * 60000, seed: 100 + i })
  }
  assert.equal(history.length, SAMPLE_FEED_COUNT + 25)
  assert.equal(new Set(history.map((post) => post.id)).size, history.length)
})

test('the same post is never inserted twice', () => {
  const base = [
    { id: 'dup', createdAt: new Date(NOW).toISOString() },
    { id: 'other', createdAt: new Date(NOW - 1000).toISOString() },
  ]
  const once = appendSamplePost(base, { now: NOW, seed: 7 })
  const twice = appendSamplePost(once, { now: NOW, seed: 7 })
  assert.equal(twice.length, once.length, 'identical seed and time yields the same id')
})

test('appending to an empty history yields exactly one post', () => {
  assert.equal(appendSamplePost([], { now: NOW, seed: 2 }).length, 1)
})

test('history persists across loads via the storage backend', () => {
  const storage = fakeStorage()
  const history = appendSamplePost(loadSampleHistory({ now: NOW, seed: 5 }, storage), { now: NOW + 1, seed: 6 })
  writeSampleHistory(history, storage)
  const restored = loadSampleHistory({ now: NOW + 999, seed: 999 }, storage)
  assert.deepEqual(restored.map((post) => post.id), history.map((post) => post.id))
})

test('a corrupted payload falls back to the baseline instead of throwing', () => {
  const storage = fakeStorage({ [SAMPLE_HISTORY_KEY]: '{not json' })
  assert.equal(readSampleHistory(storage), null)
  assert.equal(loadSampleHistory({ now: NOW, seed: 3 }, storage).length, SAMPLE_FEED_COUNT)
})

test('a disabled storage backend degrades gracefully', () => {
  assert.equal(readSampleHistory(null), null)
  assert.doesNotThrow(() => writeSampleHistory([], null))
  assert.equal(loadSampleHistory({ now: NOW, seed: 3 }, null).length, SAMPLE_FEED_COUNT)
})

test('an auto-created sample post is well-formed and stamped at now', () => {
  const post = createSamplePost({ now: NOW, seed: 9 })
  assert.equal(new Date(post.createdAt).getTime(), NOW)
  assert.equal(post.sample, true)
  assert.equal(post.status, 'active')
  assert.ok(post.id.startsWith('sample-post-'))
  for (const key of ['userId', 'userName', 'content', 'media', 'status', 'createdAt', 'reactions', 'reactedBy', 'comments']) {
    assert.ok(key in post, `post is missing ${key}`)
  }
  for (const comment of post.comments) {
    assert.equal(new Date(comment.createdAt).getTime(), NOW, 'a comment lands at the post time, never later')
  }
})

test('posts created in the same millisecond get distinct ids', () => {
  const a = createSamplePost({ now: NOW, seed: 1 })
  const b = createSamplePost({ now: NOW, seed: 2 })
  assert.notEqual(a.id, b.id)
})
