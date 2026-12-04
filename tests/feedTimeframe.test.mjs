import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FEED_TIMEFRAMES,
  DEFAULT_FEED_TIMEFRAME,
  resolveTimeframe,
  filterFeedsByTimeframe,
} from '../src/lib/feedTimeframe.js'

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0)
const DAY = 86400000
const post = (id, ms) => ({ id, createdAt: new Date(ms).toISOString() })

test('timeframes include day, week, month and year plus an all-time default', () => {
  const ids = FEED_TIMEFRAMES.map((entry) => entry.id)
  for (const id of ['day', 'week', 'month', 'year']) assert.ok(ids.includes(id), `missing ${id}`)
  assert.ok(ids.includes(DEFAULT_FEED_TIMEFRAME))
})

test('each window keeps posts inside it and drops older ones', () => {
  const feeds = [
    post('now', NOW - 60 * 1000),
    post('hours', NOW - 5 * 3600000),
    post('days', NOW - 3 * DAY),
    post('weeks', NOW - 20 * DAY),
    post('months', NOW - 200 * DAY),
    post('old', NOW - 400 * DAY),
  ]
  const ids = (tf) => filterFeedsByTimeframe(feeds, tf, NOW).map((feed) => feed.id)
  assert.deepEqual(ids('day'), ['now', 'hours'])
  assert.deepEqual(ids('week'), ['now', 'hours', 'days'])
  assert.deepEqual(ids('month'), ['now', 'hours', 'days', 'weeks'])
  assert.deepEqual(ids('year'), ['now', 'hours', 'days', 'weeks', 'months'])
  assert.deepEqual(ids('all'), feeds.map((feed) => feed.id))
})

test('the cutoff is inclusive of a post exactly on the boundary', () => {
  assert.equal(filterFeedsByTimeframe([post('edge', NOW - DAY)], 'day', NOW).length, 1)
  assert.equal(filterFeedsByTimeframe([post('just-out', NOW - DAY - 1)], 'day', NOW).length, 0)
})

test('an unknown timeframe falls back to all-time instead of emptying the page', () => {
  const feeds = [post('a', NOW - 1000), post('b', NOW - 400 * DAY)]
  assert.deepEqual(
    filterFeedsByTimeframe(feeds, 'fortnight', NOW).map((feed) => feed.id),
    ['a', 'b'],
  )
  assert.equal(resolveTimeframe('fortnight').id, DEFAULT_FEED_TIMEFRAME)
})

test('empty and non-array inputs yield an empty list', () => {
  assert.deepEqual(filterFeedsByTimeframe([], 'day', NOW), [])
  assert.deepEqual(filterFeedsByTimeframe(null, 'day', NOW), [])
  assert.deepEqual(filterFeedsByTimeframe(undefined, 'all', NOW), [])
})

test('posts with an unparseable timestamp are kept only in all-time', () => {
  const feeds = [{ id: 'bad', createdAt: 'not-a-date' }, post('good', NOW - 1000)]
  assert.deepEqual(filterFeedsByTimeframe(feeds, 'day', NOW).map((feed) => feed.id), ['good'])
  assert.deepEqual(filterFeedsByTimeframe(feeds, 'all', NOW).map((feed) => feed.id), ['bad', 'good'])
})
