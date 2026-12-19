import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FEED_CACHE_MAX_POSTS,
  FEED_CACHE_TTL_MS,
  clearFeedCache,
  dedupeFeedPostsById,
  feedCacheKey,
  isFeedCacheFresh,
  isFeedCacheUsable,
  mergeFeedCommentList,
  mergeFeedPosts,
  readFeedCache,
  writeFeedCache,
} from '../src/lib/feedCache.js'

function makeStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
    _map: map,
  }
}

const post = (id, createdAt, comments = []) => ({ id, createdAt, comments })
const comment = (id, createdAt) => ({ id, createdAt, content: id })

test('dedupeFeedPostsById keeps the first occurrence of each id', () => {
  const list = dedupeFeedPostsById([
    { id: 'a' }, { id: 'b' }, { id: 'a' }, null, { id: 'c' },
  ])
  assert.deepEqual(list.map((p) => p.id), ['a', 'b', 'c'])
  assert.deepEqual(dedupeFeedPostsById(null), [])
})

test('mergeFeedCommentList unions by id, oldest first', () => {
  const merged = mergeFeedCommentList(
    [comment('c1', '2026-01-01T00:00:00.000Z'), comment('c2', '2026-01-02T00:00:00.000Z')],
    [comment('c2', '2026-01-02T00:00:00.000Z'), comment('c3', '2026-01-03T00:00:00.000Z')],
  )
  assert.deepEqual(merged.map((c) => c.id), ['c1', 'c2', 'c3'])
})

test('mergeFeedPosts dedupes by id, newest first, and unions comments', () => {
  const existing = [
    post('p1', '2026-01-01T00:00:00.000Z', [comment('c1', '2026-01-01T01:00:00.000Z')]),
    post('p2', '2026-01-05T00:00:00.000Z'),
  ]
  const incoming = [
    post('p1', '2026-01-01T00:00:00.000Z', [comment('c2', '2026-01-01T02:00:00.000Z')]),
    post('p3', '2026-01-09T00:00:00.000Z'),
  ]
  const merged = mergeFeedPosts(existing, incoming)
  assert.deepEqual(merged.map((p) => p.id), ['p3', 'p2', 'p1'])
  const p1 = merged.find((p) => p.id === 'p1')
  assert.deepEqual(p1.comments.map((c) => c.id), ['c1', 'c2'])
})

test('mergeFeedPosts lets the incoming snapshot win on shared fields', () => {
  const merged = mergeFeedPosts(
    [post('p1', '2026-01-01T00:00:00.000Z')].map((p) => ({ ...p, content: 'old' })),
    [post('p1', '2026-01-01T00:00:00.000Z')].map((p) => ({ ...p, content: 'new' })),
  )
  assert.equal(merged[0].content, 'new')
})

test('the freshness windows follow the TTL and max age', () => {
  const now = 1_000_000_000_000
  assert.equal(feedCacheKey('u1'), `nexus.feed-cache.v1:u1`)
  assert.equal(feedCacheKey(''), 'nexus.feed-cache.v1:anonymous')

  assert.equal(isFeedCacheFresh({ savedAt: now - 1000 }, now), true)
  assert.equal(isFeedCacheFresh({ savedAt: now - FEED_CACHE_TTL_MS - 1 }, now), false)
  assert.equal(isFeedCacheFresh(null, now), false)

  assert.equal(isFeedCacheUsable({ savedAt: now - FEED_CACHE_TTL_MS * 10 }, now), true)
  assert.equal(isFeedCacheUsable({ savedAt: now - 48 * 60 * 60 * 1000 }, now), false)
})

test('writeFeedCache round-trips a bounded, deduplicated snapshot', () => {
  const storage = makeStorage()
  const many = Array.from({ length: FEED_CACHE_MAX_POSTS + 40 }, (_, i) => post(`p${i}`, new Date(2026, 0, 1, 0, i).toISOString()))
  many.push(many[0])
  writeFeedCache('u1', many, { source: 'live', storage, now: 5 })

  const entry = readFeedCache('u1', storage)
  assert.equal(entry.source, 'live')
  assert.equal(entry.savedAt, 5)
  assert.equal(entry.posts.length, FEED_CACHE_MAX_POSTS)
  assert.equal(readFeedCache('missing', storage), null)

  clearFeedCache('u1', storage)
  assert.equal(readFeedCache('u1', storage), null)
})

test('a corrupt cache entry is ignored rather than thrown', () => {
  const storage = makeStorage()
  storage.setItem(feedCacheKey('u1'), '{ not json')
  assert.equal(readFeedCache('u1', storage), null)
  storage.setItem(feedCacheKey('u1'), JSON.stringify({ posts: 'nope' }))
  assert.equal(readFeedCache('u1', storage), null)
})
