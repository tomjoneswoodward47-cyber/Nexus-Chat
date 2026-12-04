import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SAMPLE_FEED_DAYS,
  SAMPLE_FEED_MIN_PER_DAY,
  SAMPLE_FEED_MAX_PER_DAY,
  SAMPLE_FEED_RECENT_DAYS,
  createSampleFeeds,
  createSamplePost,
} from '../src/data/sampleFeeds.js'

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0)
const SEED = 1234567
const DAY = 86400000

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10)
const at = (post) => new Date(post.createdAt).getTime()

test('the baseline fills at least one Feed page and stays within the per-day bounds', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  // The Feed shows 7–10 posts per page, so the baseline must fill at least one.
  assert.ok(posts.length >= 7, 'the baseline fills a feed page')
  assert.ok(posts.length >= SAMPLE_FEED_DAYS * SAMPLE_FEED_MIN_PER_DAY)
  assert.ok(posts.length <= SAMPLE_FEED_DAYS * SAMPLE_FEED_MAX_PER_DAY)
})

test('every calendar day carries the configured per-day number of posts', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  const perDay = new Map()
  for (const post of posts) {
    const key = dayKey(at(post))
    perDay.set(key, (perDay.get(key) ?? 0) + 1)
  }
  assert.equal(perDay.size, SAMPLE_FEED_DAYS, 'the window spans a full year of days')
  for (const [key, count] of perDay) {
    assert.ok(
      count >= SAMPLE_FEED_MIN_PER_DAY && count <= SAMPLE_FEED_MAX_PER_DAY,
      `${key} has ${count} posts`,
    )
  }
})

test('sample timestamps stay inside the rolling window and never land in the future', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  const todayStart = Math.floor(NOW / DAY) * DAY
  const earliest = todayStart - (SAMPLE_FEED_DAYS - 1) * DAY
  for (const post of posts) {
    const ms = at(post)
    assert.ok(Number.isFinite(ms), 'createdAt must be a valid date')
    assert.ok(ms >= earliest, 'post is on or after the window start')
    assert.ok(ms <= NOW, 'post is on or before now')
  }
})

test('posts within a day are spread evenly rather than clustered', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  const groups = new Map()
  for (const post of posts) {
    const key = dayKey(at(post))
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(at(post))
  }
  // Inspect a full (non-current) day in the middle of the window.
  const sample = groups.get(dayKey(NOW - 30 * DAY))
  const spread = Math.max(...sample) - Math.min(...sample)
  assert.ok(spread >= 0.5 * DAY, `posts span ${spread}ms of the day`)
})

test('sample posts are ordered newest first like the live feed', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  const times = posts.map(at)
  const sorted = [...times].sort((a, b) => b - a)
  assert.deepEqual(times, sorted)
})

test('generation reproduces for a fixed seed and draws known authors', () => {
  const first = createSampleFeeds({ now: NOW, seed: SEED })
  const second = createSampleFeeds({ now: NOW, seed: SEED })
  assert.deepEqual(first, second, 'the same seed yields the same feed')

  const ids = first.map((post) => post.userId)
  for (const id of ids) assert.match(id, /^sample-/, 'author is from the sample pool')
  assert.ok(new Set(ids).size > 1, 'the feed mixes more than one account')
})

test('different seeds vary the author assignment', () => {
  const sets = new Set()
  for (let seed = 1; seed <= 20; seed += 1) {
    sets.add(createSampleFeeds({ now: NOW, seed }).map((post) => post.userId).join(','))
  }
  assert.ok(sets.size > 1, 'the account assignment varies across seeds')
})

test('sample posts carry the same shape the live feed renders', () => {
  const [post] = createSampleFeeds({ now: NOW, seed: SEED })
  for (const key of ['id', 'userId', 'userName', 'userAvatar', 'content', 'media', 'status', 'createdAt', 'reactions', 'reactedBy', 'comments']) {
    assert.ok(key in post, `post is missing ${key}`)
  }
  assert.equal(post.status, 'active')
  assert.ok(Array.isArray(post.media) && post.media.length === 0)
  assert.ok(typeof post.content === 'string' && post.content.length > 0)
  assert.equal(post.sample, true)
})

test('sample comments never appear after the post or after now', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  for (const post of posts) {
    const postAt = at(post)
    for (const comment of post.comments) {
      const commentAt = new Date(comment.createdAt).getTime()
      assert.ok(commentAt >= postAt, 'comment is not before its post')
      assert.ok(commentAt <= NOW, 'comment is not in the future')
      assert.equal(comment.status, 'active')
      assert.equal(comment.parentId, null)
    }
  }
})

test('a clock before the window still yields a full baseline', () => {
  const early = Date.UTC(2023, 0, 1, 9, 0, 0)
  const posts = createSampleFeeds({ now: early, seed: SEED })
  assert.ok(posts.length >= SAMPLE_FEED_DAYS * SAMPLE_FEED_MIN_PER_DAY)
  for (const post of posts) {
    assert.ok(at(post) <= early, 'no post is future-dated')
  }
})

test('a new auto-created post uses a random recent day and time, never the future', () => {
  const todayStart = Math.floor(NOW / DAY) * DAY
  const floor = todayStart - SAMPLE_FEED_RECENT_DAYS * DAY
  const timestamps = new Set()
  for (let seed = 1; seed <= 40; seed += 1) {
    const post = createSamplePost({ now: NOW, seed })
    const ms = at(post)
    assert.ok(ms <= NOW, 'never future-dated')
    assert.ok(ms >= floor, 'within the recent window')
    timestamps.add(ms)
  }
  // A sequential 1-minute cadence would collapse to a handful of values.
  assert.ok(timestamps.size > 20, 'timestamps are randomly distributed, not sequential')
})
