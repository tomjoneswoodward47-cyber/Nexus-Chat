import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SAMPLE_HISTORY_KEY,
  SAMPLE_HISTORY_MAX_POSTS,
  readSampleHistory,
  writeSampleHistory,
  loadSampleHistory,
  appendSamplePost,
  growSampleHistory,
} from '../src/lib/sampleFeedHistory.js'
import {
  SAMPLE_FEED_DAYS,
  SAMPLE_FEED_MIN_PER_DAY,
  SAMPLE_FEED_RECENT_DAYS,
  createSamplePost,
} from '../src/data/sampleFeeds.js'

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0)
const DAY = 86400000

// Minimal in-memory stand-in for window.localStorage.
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
  }
}

test('a fresh load seeds the baseline history', () => {
  const storage = fakeStorage()
  const history = loadSampleHistory({ now: NOW, seed: 42 }, storage)
  assert.ok(history.length >= SAMPLE_FEED_DAYS * SAMPLE_FEED_MIN_PER_DAY)
  // The seeded baseline is written straight back so it stays stable.
  assert.equal(readSampleHistory(storage)?.length, history.length)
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
  const baseline = history.length
  for (let i = 1; i <= 25; i += 1) {
    history = appendSamplePost(history, { now: NOW + i * 60000, seed: 100 + i })
  }
  assert.equal(history.length, baseline + 25)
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

test('growing the history adds a post to storage without touching the caller view', () => {
  const storage = fakeStorage()
  const base = loadSampleHistory({ now: NOW, seed: 11 }, storage)
  const baseline = base.length
  const grown = growSampleHistory({ now: NOW, seed: 200 }, storage)
  assert.equal(grown.length, baseline + 1)
  // The on-screen list the caller already holds is never mutated by the growth.
  assert.equal(base.length, baseline)
  // A later load (a reload or Refresh) sees the silently grown post.
  const restored = loadSampleHistory({ now: NOW, seed: 999 }, storage)
  assert.equal(restored.length, grown.length)
  assert.ok(restored.some((post) => post.id === grown[0].id))
})

test('growth still persists at the persistence ceiling, where a post in means a post out', () => {
  const storage = fakeStorage()
  const full = []
  for (let i = 0; i < SAMPLE_HISTORY_MAX_POSTS; i += 1) {
    full.push({ id: `old${i}`, createdAt: new Date(NOW - 30 * DAY - i * 60000).toISOString() })
  }
  writeSampleHistory(full, storage)

  const grown = growSampleHistory({ now: NOW, seed: 321 }, storage)
  assert.equal(grown.length, SAMPLE_HISTORY_MAX_POSTS, 'the ceiling holds the length steady')

  // The length did not change, but the new post must still have been written.
  const restored = readSampleHistory(storage)
  assert.ok(
    restored.some((post) => String(post.id).startsWith('sample-post-')),
    'the grown post persisted even though the length was unchanged',
  )
  assert.ok(!restored.some((post) => post.id === `old${SAMPLE_HISTORY_MAX_POSTS - 1}`), 'the oldest post was trimmed')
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
  assert.ok(loadSampleHistory({ now: NOW, seed: 3 }, storage).length >= SAMPLE_FEED_DAYS * SAMPLE_FEED_MIN_PER_DAY)
})

test('a disabled storage backend degrades gracefully', () => {
  assert.equal(readSampleHistory(null), null)
  assert.doesNotThrow(() => writeSampleHistory([], null))
  assert.ok(loadSampleHistory({ now: NOW, seed: 3 }, null).length >= SAMPLE_FEED_DAYS * SAMPLE_FEED_MIN_PER_DAY)
})

test('the full-year baseline fits under the persistence ceiling', () => {
  const baseline = loadSampleHistory({ now: NOW, seed: 42 }, fakeStorage())
  assert.ok(baseline.length <= SAMPLE_HISTORY_MAX_POSTS, 'the baseline is never trimmed')
})

test('an oversized history is capped on write and read, keeping the newest posts', () => {
  const storage = fakeStorage()
  const posts = []
  for (let i = 0; i < SAMPLE_HISTORY_MAX_POSTS + 50; i += 1) {
    posts.push({ id: `p${i}`, createdAt: new Date(NOW - i * 1000).toISOString() })
  }
  writeSampleHistory(posts, storage)
  const restored = readSampleHistory(storage)
  assert.equal(restored.length, SAMPLE_HISTORY_MAX_POSTS)
  assert.equal(restored[0].id, 'p0', 'the newest post is kept')
  assert.ok(!restored.some((post) => post.id === `p${SAMPLE_HISTORY_MAX_POSTS + 49}`), 'the oldest is trimmed')
})

test('appending past the ceiling trims the oldest posts and keeps the new one', () => {
  // A history that already sits at the ceiling, all older than the recent
  // window a freshly auto-created post lands in.
  const full = []
  for (let i = 0; i < SAMPLE_HISTORY_MAX_POSTS; i += 1) {
    full.push({ id: `old${i}`, createdAt: new Date(NOW - 30 * DAY - i * 60000).toISOString() })
  }
  const grown = appendSamplePost(full, { now: NOW, seed: 5 })
  assert.equal(grown.length, SAMPLE_HISTORY_MAX_POSTS, 'the history never exceeds the ceiling')
  assert.ok(grown.some((post) => String(post.id).startsWith('sample-post-')), 'the new post is kept')
  assert.ok(!grown.some((post) => post.id === `old${SAMPLE_HISTORY_MAX_POSTS - 1}`), 'the oldest post is trimmed')
})

test('an auto-created sample post is well-formed and dated in the recent past', () => {
  const post = createSamplePost({ now: NOW, seed: 9 })
  const ms = new Date(post.createdAt).getTime()
  const todayStart = Math.floor(NOW / DAY) * DAY
  assert.ok(ms <= NOW, 'never future-dated')
  assert.ok(ms >= todayStart - SAMPLE_FEED_RECENT_DAYS * DAY, 'within the recent window')
  assert.equal(post.sample, true)
  assert.equal(post.status, 'active')
  assert.ok(post.id.startsWith('sample-post-'))
  for (const key of ['userId', 'userName', 'content', 'media', 'status', 'createdAt', 'reactions', 'reactedBy', 'comments']) {
    assert.ok(key in post, `post is missing ${key}`)
  }
  for (const comment of post.comments) {
    const commentMs = new Date(comment.createdAt).getTime()
    assert.ok(commentMs >= ms, 'a comment never precedes its post')
    assert.ok(commentMs <= NOW, 'a comment never lands in the future')
  }
})

test('posts created in the same millisecond get distinct ids', () => {
  const a = createSamplePost({ now: NOW, seed: 1 })
  const b = createSamplePost({ now: NOW, seed: 2 })
  assert.notEqual(a.id, b.id)
})

// A partially written or older-version entry must still render: the loader
// repairs it rather than dropping it, so historical posts never go missing over
// a cosmetic defect. Only an entry with no recoverable identity is discarded.

test('a partially written entry is repaired rather than dropped', () => {
  const storage = fakeStorage({
    [SAMPLE_HISTORY_KEY]: JSON.stringify([
      { id: 'legacy-1', createdAt: new Date(NOW).toISOString(), content: 'Hello world', userName: 'Ana' },
    ]),
  })
  const restored = readSampleHistory(storage)
  assert.equal(restored.length, 1, 'the entry survives')
  const [post] = restored
  assert.equal(post.id, 'legacy-1')
  assert.equal(post.content, 'Hello world')
  assert.equal(post.userName, 'Ana')
  // The fields the renderer expects are always given back a safe value.
  assert.equal(post.updatedAt, post.createdAt)
  assert.deepEqual(post.media, [])
  assert.deepEqual(post.reactions, {})
  assert.deepEqual(post.reactedBy, {})
  assert.deepEqual(post.comments, [])
  assert.equal(post.status, 'active')
  assert.equal(post.userAvatar, null)
  assert.equal(post.sample, true)
})

test('an entry without a usable identity is dropped, valid entries survive', () => {
  const storage = fakeStorage({
    [SAMPLE_HISTORY_KEY]: JSON.stringify([
      { createdAt: new Date(NOW).toISOString(), content: 'no id' },
      { id: 'bad-date', createdAt: 'not-a-date' },
      null,
      'not an object',
      { id: 'good', createdAt: new Date(NOW - 1000).toISOString(), content: 'keep me' },
    ]),
  })
  const restored = readSampleHistory(storage)
  assert.equal(restored.length, 1, 'only the recoverable entry is kept')
  assert.equal(restored[0].id, 'good')
  assert.equal(restored[0].content, 'keep me')
})

test('a history of only unusable entries falls back to a fresh baseline', () => {
  const storage = fakeStorage({
    [SAMPLE_HISTORY_KEY]: JSON.stringify([{ content: 'no id' }, { id: 'x' }]),
  })
  assert.equal(readSampleHistory(storage), null)
  assert.ok(loadSampleHistory({ now: NOW, seed: 3 }, storage).length >= SAMPLE_FEED_DAYS * SAMPLE_FEED_MIN_PER_DAY)
})
