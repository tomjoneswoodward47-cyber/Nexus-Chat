import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FEED_PAGE_SIZE,
  FEED_PAGE_SIZE_MAX,
  FEED_PAGE_SIZE_MIN,
  clampPageIndex,
  paginateFeeds,
  sortFeedsByDateDesc,
} from '../src/lib/feedPagination.js'

const post = (id) => ({ id })
const makeFeeds = (count) => Array.from({ length: count }, (_, i) => post(i))

test('the feed page size stays within the required 7-10 range', () => {
  assert.ok(FEED_PAGE_SIZE >= FEED_PAGE_SIZE_MIN, 'page size is at least 7')
  assert.ok(FEED_PAGE_SIZE <= FEED_PAGE_SIZE_MAX, 'page size is at most 10')
  assert.ok(FEED_PAGE_SIZE_MIN >= 7 && FEED_PAGE_SIZE_MAX <= 10, 'the bounds themselves sit in range')
})

test('a full page holds exactly the page size and reports the totals', () => {
  const result = paginateFeeds(makeFeeds(40), 0)
  assert.equal(result.pageItems.length, FEED_PAGE_SIZE)
  assert.equal(result.pageSize, FEED_PAGE_SIZE)
  assert.equal(result.total, 40)
  assert.equal(result.pageCount, Math.ceil(40 / FEED_PAGE_SIZE))
})

test('pages slice the list in order so the sort order is preserved across pages', () => {
  const feeds = makeFeeds(20) // id 0 is the first (newest) item
  const page0 = paginateFeeds(feeds, 0).pageItems.map((p) => p.id)
  const page1 = paginateFeeds(feeds, 1).pageItems.map((p) => p.id)
  const page2 = paginateFeeds(feeds, 2).pageItems.map((p) => p.id)

  assert.deepEqual(page0, feeds.slice(0, FEED_PAGE_SIZE).map((p) => p.id))
  assert.deepEqual(page1, feeds.slice(FEED_PAGE_SIZE, 2 * FEED_PAGE_SIZE).map((p) => p.id))
  // Concatenating the pages reproduces the source list exactly, once per item.
  assert.deepEqual([...page0, ...page1, ...page2], feeds.map((p) => p.id))
})

test('a short final page returns only the remaining items', () => {
  const last = paginateFeeds(makeFeeds(FEED_PAGE_SIZE + 2), 1)
  assert.equal(last.pageItems.length, 2)
  assert.equal(last.pageCount, 2)
})

test('an out-of-range page index clamps instead of pointing at a missing page', () => {
  assert.equal(paginateFeeds(makeFeeds(3), 9).pageIndex, 0)
  assert.equal(paginateFeeds(makeFeeds(3), -5).pageIndex, 0)
  assert.equal(clampPageIndex(5, 2), 1)
  assert.equal(clampPageIndex(-1, 2), 0)
  assert.equal(clampPageIndex(2, 0), 0)
})

test('an empty list has no pages and yields no items', () => {
  const result = paginateFeeds([], 0)
  assert.deepEqual(result.pageItems, [])
  assert.equal(result.pageCount, 0)
  assert.equal(result.pageIndex, 0)
})

test('non-array input and invalid page sizes degrade gracefully', () => {
  assert.deepEqual(paginateFeeds(null, 0).pageItems, [])
  assert.deepEqual(paginateFeeds(undefined, 3).pageItems, [])
  assert.equal(paginateFeeds([post(1)], 0, 0).pageSize, FEED_PAGE_SIZE)
  assert.equal(paginateFeeds([post(1)], 0, 'nope').pageSize, FEED_PAGE_SIZE)
})

test('the same feed paginates identically regardless of viewport (consistency)', () => {
  // The helper takes no viewport input, so the same feed always splits the same
  // way — the post count per page is consistent across every screen and device.
  const feeds = makeFeeds(25)
  const a = paginateFeeds(feeds, 0)
  const b = paginateFeeds(feeds, 0)
  assert.equal(a.pageSize, b.pageSize)
  assert.deepEqual(a.pageItems, b.pageItems)
  assert.equal(a.pageItems.length, FEED_PAGE_SIZE)
})

test('posts are ordered newest-first by creation date, whatever the input order', () => {
  const at = (iso) => ({ id: iso, createdAt: iso })
  const chronological = [
    at('2024-01-23T00:00:00.000Z'),
    at('2025-06-01T12:00:00.000Z'),
    at('2026-12-04T09:30:00.000Z'),
  ]
  // Shuffled input still resolves to descending date order.
  const sorted = sortFeedsByDateDesc([chronological[1], chronological[2], chronological[0]])
  assert.deepEqual(sorted.map((p) => p.createdAt), [
    '2026-12-04T09:30:00.000Z',
    '2025-06-01T12:00:00.000Z',
    '2024-01-23T00:00:00.000Z',
  ])
})

test('sorting is stable and tolerant of missing timestamps', () => {
  const same = '2026-01-01T00:00:00.000Z'
  const input = [
    { id: 'a', createdAt: same },
    { id: 'no-date' },
    { id: 'b', createdAt: same },
    { id: 'bad', createdAt: 'not-a-date' },
  ]
  const sorted = sortFeedsByDateDesc(input)
  // Equal timestamps keep their original relative order (stable), and posts
  // without a usable timestamp sink to the end.
  assert.deepEqual(sorted.map((p) => p.id), ['a', 'b', 'no-date', 'bad'])
  // The source list is never mutated.
  assert.deepEqual(input.map((p) => p.id), ['a', 'no-date', 'b', 'bad'])
})

test('sorting degrades gracefully for non-array input', () => {
  assert.deepEqual(sortFeedsByDateDesc(null), [])
  assert.deepEqual(sortFeedsByDateDesc(undefined), [])
  assert.deepEqual(sortFeedsByDateDesc('nope'), [])
})
