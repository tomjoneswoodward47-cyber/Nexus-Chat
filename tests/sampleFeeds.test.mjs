import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FEED_AUTHORS,
  SAMPLE_COMMENT_MAX,
  SAMPLE_FEED_DAYS,
  SAMPLE_FEED_MAX_PER_DAY,
  SAMPLE_FEED_MIN_PER_DAY,
  buildPostComments,
  createDailyBatch,
  createSampleFeeds,
  createSamplePost,
  dailyBatchKey,
  dailyPostCount,
} from '../src/data/sampleFeeds.js'

const DAY_MS = 86400000
const NOW = Date.UTC(2026, 0, 15, 12, 0, 0)

// ---------------------------------------------------------------- author cast

test('the author cast spans the required countries with full locale metadata', () => {
  const countries = new Set(FEED_AUTHORS.map((author) => author.countryName))
  for (const name of ['Japan', 'Brazil', 'France', 'India', 'Germany', 'Kenya', 'Mexico', 'South Korea', 'United States']) {
    assert.ok(countries.has(name), `missing author for ${name}`)
  }
  for (const author of FEED_AUTHORS) {
    assert.ok(author.id && author.name, 'author needs an id and name')
    assert.ok(author.handle, `${author.name} needs a handle`)
    assert.ok(author.countryName, `${author.name} needs a country`)
    assert.match(author.countryCode, /^[A-Z]{2}$/)
    assert.ok(author.flagEmoji, `${author.name} needs a flag`)
    assert.ok(author.nativeLanguage, `${author.name} needs a native language`)
  }
})

test('the cast writes in several distinct languages', () => {
  const languages = new Set(FEED_AUTHORS.map((author) => author.nativeLanguage))
  assert.ok(languages.size >= 6, 'expected a multi-language community')
  for (const language of ['English', 'Japanese', 'Portuguese', 'French', 'Hindi', 'German', 'Swahili', 'Spanish', 'Korean']) {
    assert.ok(languages.has(language), `missing posts in ${language}`)
  }
})

// ------------------------------------------------------------- batch keys

test('dailyBatchKey formats a UTC day as YYYY-MM-DD', () => {
  assert.equal(dailyBatchKey(Date.UTC(2026, 0, 5, 23, 30, 0)), '2026-01-05')
  assert.equal(dailyBatchKey(Date.UTC(2025, 11, 31, 0, 5, 0)), '2025-12-31')
})

test('a day always resolves to 4 or 5 posts', () => {
  for (let offset = 0; offset < 400; offset += 1) {
    const key = dailyBatchKey(NOW - offset * DAY_MS)
    const count = dailyPostCount(key)
    assert.ok(count >= SAMPLE_FEED_MIN_PER_DAY && count <= SAMPLE_FEED_MAX_PER_DAY, `${key} -> ${count}`)
  }
})

test('a daily batch is deterministic and idempotent', () => {
  const key = '2026-01-15'
  const first = createDailyBatch(key, { now: NOW })
  const second = createDailyBatch(key, { now: NOW })
  assert.deepEqual(first, second)
  assert.equal(first.length, dailyPostCount(key))
  for (const post of first) {
    assert.ok(post.id.startsWith(`sample-${key}-`))
    assert.equal(post.createdAt.slice(0, 10), key)
    assert.ok(post.content.length > 0)
  }
})

// ------------------------------------------------------------- history

test('the generated history spans two years and never lands in the future', () => {
  const feeds = createSampleFeeds({ now: NOW })
  assert.ok(feeds.length > 3000, `expected a dense history, got ${feeds.length}`)

  const times = feeds.map((post) => Date.parse(post.createdAt))
  const earliest = Math.min(...times)
  const latest = Math.max(...times)
  assert.ok(NOW - earliest > (SAMPLE_FEED_DAYS - 1) * DAY_MS, 'oldest post should be ~2 years back')
  assert.ok(NOW - earliest < (SAMPLE_FEED_DAYS + 1) * DAY_MS, 'oldest post should not exceed the window')
  assert.ok(latest <= NOW, 'no post may be in the future')

  const days = new Set(feeds.map((post) => post.createdAt.slice(0, 10)))
  assert.equal(days.size, SAMPLE_FEED_DAYS + 1)
})

test('the history is deterministic for a fixed clock', () => {
  const a = createSampleFeeds({ now: NOW })
  const b = createSampleFeeds({ now: NOW })
  assert.deepEqual(a, b)
})

test('posts carry the locale metadata the feed renders', () => {
  const feeds = createDailyBatch('2026-01-15', { now: NOW })
  const authorIds = new Set(FEED_AUTHORS.map((author) => author.id))
  for (const post of feeds) {
    assert.ok(authorIds.has(post.userId))
    assert.equal(post.authorName, post.userName)
    assert.ok(post.authorHandle)
    assert.ok(post.countryName)
    assert.ok(post.countryCode)
    assert.ok(post.flagEmoji)
    assert.equal(post.language, post.nativeLanguage)
    assert.ok(post.createdAt.startsWith('2026-01-15'))
  }
})

test('a share of generated posts carry valid photo media', () => {
  const history = createSampleFeeds({ now: NOW })
  const withMedia = history.filter((post) => post.media.length > 0)
  assert.ok(withMedia.length > 0, 'expected some generated posts to carry photos')
  assert.ok(withMedia.length < history.length, 'not every post should carry photos')
  for (const post of withMedia) {
    assert.ok(post.media.length >= 1 && post.media.length <= 3, `unexpected media count ${post.media.length}`)
    for (const item of post.media) {
      assert.equal(item.type, 'image')
      assert.match(item.url, /^https:\/\//, 'media must be an absolute https photo URL')
      assert.ok(item.name, 'media needs a file name')
    }
  }
  // Posts without media still expose an (empty) array so the feed never branches.
  for (const post of createDailyBatch('2026-01-15', { now: NOW })) {
    assert.ok(Array.isArray(post.media))
  }
})

test('post ids are unique across the whole history', () => {
  const feeds = createSampleFeeds({ now: NOW })
  const ids = new Set(feeds.map((post) => post.id))
  assert.equal(ids.size, feeds.length)
})

// ------------------------------------------------------------- comments

test('every post gets a stable random comment count in range', () => {
  const post = createDailyBatch('2026-01-15', { now: NOW })[0]
  const first = buildPostComments(post.id, { createdAt: Date.parse(post.createdAt), authorId: post.userId })
  const second = buildPostComments(post.id, { createdAt: Date.parse(post.createdAt), authorId: post.userId })
  assert.deepEqual(first, second)
  assert.ok(first.length >= 0 && first.length <= SAMPLE_COMMENT_MAX)

  const counts = new Set()
  for (let i = 0; i < 60; i += 1) {
    counts.add(buildPostComments(`sample-2026-01-15-${i}`).length)
  }
  assert.ok(counts.size > 1, 'comment counts should vary between posts')
})

test('comments are written by distinct profiles in varied languages', () => {
  const feeds = createSampleFeeds({ now: NOW })
  const languages = new Set()
  let checked = 0
  for (const post of feeds) {
    if (!post.comments.length) continue
    // No commenter repeats within one post, and never the post's own author.
    const authors = post.comments.map((comment) => comment.userId)
    assert.equal(new Set(authors).size, authors.length)
    assert.ok(!authors.includes(post.userId))
    for (const comment of post.comments) {
      languages.add(comment.language)
      assert.ok(comment.content.length > 0)
      assert.ok(comment.id.startsWith(post.id))
    }
    checked += 1
    if (checked > 200) break
  }
  assert.ok(checked > 0, 'expected posts with comments')
  assert.ok(languages.size >= 5, `expected multi-language comments, got ${languages.size}`)
})

// ------------------------------------------------------------- live post

test('createSamplePost returns a fresh, empty post for the composer', () => {
  const post = createSamplePost({ now: NOW, seed: 7 })
  assert.ok(post.id.startsWith('sample-user-'))
  assert.equal(post.createdAt, new Date(NOW).toISOString())
  assert.deepEqual(post.comments, [])
  assert.equal(post.status, 'active')
  assert.ok(createSamplePost({ now: NOW, seed: 8 }).id !== post.id)
})
