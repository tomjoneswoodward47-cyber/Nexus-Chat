import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SAMPLE_FEED_COUNT,
  SAMPLE_FEED_EARLIEST,
  createSampleFeeds,
} from '../src/data/sampleFeeds.js'

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0)
const SEED = 1234567

test('the sample feed seeds at least a full Feed page of posts', () => {
  // The Feed shows 7–10 posts per page, so the baseline must fill at least one.
  assert.ok(SAMPLE_FEED_COUNT >= 7, 'the baseline fills a feed page')
  assert.equal(createSampleFeeds({ now: NOW, seed: SEED }).length, SAMPLE_FEED_COUNT)
})

test('sample timestamps span 23 January 2024 to the current date', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  for (const post of posts) {
    const at = new Date(post.createdAt).getTime()
    assert.ok(Number.isFinite(at), 'createdAt must be a valid date')
    assert.ok(at >= SAMPLE_FEED_EARLIEST, 'post is on or after 23 Jan 2024')
    assert.ok(at <= NOW, 'post is on or before now')
  }

  const times = posts.map((post) => new Date(post.createdAt).getTime())
  const oldest = Math.min(...times)
  const newest = Math.max(...times)
  // The oldest post sits on the 23 January 2024 floor (within a few hours).
  assert.ok(oldest - SAMPLE_FEED_EARLIEST <= 6 * 3600000)
  // The newest post is within roughly an hour and a half of "now".
  assert.ok(NOW - newest <= 92 * 60000)
})

test('sample posts are ordered newest first like the live feed', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  const times = posts.map((post) => new Date(post.createdAt).getTime())
  const sorted = [...times].sort((a, b) => b - a)
  assert.deepEqual(times, sorted)
})

test('random user assignment reproduces for a fixed seed and draws known authors', () => {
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
    const postAt = new Date(post.createdAt).getTime()
    for (const comment of post.comments) {
      const at = new Date(comment.createdAt).getTime()
      assert.ok(at >= postAt, 'comment is not before its post')
      assert.ok(at <= NOW, 'comment is not in the future')
      assert.equal(comment.status, 'active')
      assert.equal(comment.parentId, null)
    }
  }
})

test('a clock before the start of the window still yields the full baseline', () => {
  const posts = createSampleFeeds({ now: Date.UTC(2023, 0, 1), seed: SEED })
  assert.equal(posts.length, SAMPLE_FEED_COUNT)
  for (const post of posts) assert.ok(Number.isFinite(new Date(post.createdAt).getTime()))
})
