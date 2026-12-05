import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  LANGUAGES,
  SAMPLE_FEED_DAYS,
  SAMPLE_FEED_MIN_PER_DAY,
  SAMPLE_FEED_MAX_PER_DAY,
  SAMPLE_FEED_RECENT_DAYS,
  createSampleFeeds,
  createSamplePost,
} from '../src/data/sampleFeeds.js'

// The sample feed carries multi-language generic posts, each clearly labelled
// with the name of the language it is written in. These checks assert the
// variety, the labelling, and that the feed keeps spanning both historical and
// recent content after the algorithm change.

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0)
const SEED = 424242
const DAY = 86400000

const languageByName = new Map(LANGUAGES.map((entry) => [entry.name, entry]))
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10)

test('multiple distinct, named languages are available for generic posts', () => {
  assert.ok(LANGUAGES.length >= 5, 'the pool spans several languages')
  const names = new Set()
  const codes = new Set()
  for (const entry of LANGUAGES) {
    assert.equal(typeof entry.code, 'string')
    assert.ok(entry.code.length > 0, 'each language has a code')
    assert.equal(typeof entry.name, 'string')
    assert.ok(entry.name.length > 0, 'each language has a display name')
    assert.ok(Array.isArray(entry.posts) && entry.posts.length >= 1, `${entry.name} has copy`)
    for (const text of entry.posts) {
      assert.equal(typeof text, 'string')
      assert.ok(text.trim().length > 0, `${entry.name} copy is non-empty`)
    }
    names.add(entry.name)
    codes.add(entry.code)
  }
  assert.equal(names.size, LANGUAGES.length, 'language names are unique')
  assert.equal(codes.size, LANGUAGES.length, 'language codes are unique')
})

test('every baseline post is labelled with a language and matches its copy', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  for (const post of posts) {
    assert.equal(typeof post.language, 'string', 'the post carries a language label')
    const entry = languageByName.get(post.language)
    assert.ok(entry, `"${post.language}" is a known language name`)
    assert.ok(entry.posts.includes(post.content), 'the content is written in the labelled language')
  }
})

test('the feed mixes many languages and many distinct posts', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  const languages = new Set(posts.map((post) => post.language))
  const contents = new Set(posts.map((post) => post.content))
  assert.ok(languages.size >= 5, `the feed mixes ${languages.size} languages`)
  assert.ok(contents.size >= LANGUAGES.length, 'the feed draws on the full copy pool')
})

test('the feed spans historical and recent content', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  const times = posts.map((post) => new Date(post.createdAt).getTime())
  const todayStart = Math.floor(NOW / DAY) * DAY
  const windowStart = todayStart - (SAMPLE_FEED_DAYS - 1) * DAY

  assert.ok(Math.min(...times) - windowStart < DAY, 'the feed reaches back to the start of the window')
  assert.ok(NOW - Math.max(...times) < DAY, 'the feed carries fresh, recent posts')
  assert.ok(
    times.some((time) => time >= NOW - SAMPLE_FEED_RECENT_DAYS * DAY),
    'recent posts are present within the recent window',
  )
  assert.ok(
    times.some((time) => time < windowStart + DAY),
    'historical posts are present at the far end of the window',
  )
})

test('the volume increased: more posts per day than the original 3–5', () => {
  // The original generator seeded 3–5 posts per day; the broader feed raises it.
  assert.ok(SAMPLE_FEED_MIN_PER_DAY >= 5, 'the daily minimum was raised')
  assert.ok(SAMPLE_FEED_MAX_PER_DAY >= SAMPLE_FEED_MIN_PER_DAY)

  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  assert.ok(posts.length >= SAMPLE_FEED_DAYS * SAMPLE_FEED_MIN_PER_DAY)

  const perDay = new Map()
  for (const post of posts) {
    const key = dayKey(new Date(post.createdAt).getTime())
    perDay.set(key, (perDay.get(key) ?? 0) + 1)
  }
  assert.equal(perDay.size, SAMPLE_FEED_DAYS, 'the window still spans a full year of days')
  for (const [key, count] of perDay) {
    assert.ok(
      count >= SAMPLE_FEED_MIN_PER_DAY && count <= SAMPLE_FEED_MAX_PER_DAY,
      `${key} carries ${count} posts`,
    )
  }
})

test('an auto-created post is labelled with a language and matches its copy', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const post = createSamplePost({ now: NOW, seed })
    const entry = languageByName.get(post.language)
    assert.ok(entry, `"${post.language}" is a known language name`)
    assert.ok(entry.posts.includes(post.content), 'the content matches the labelled language')
  }
})

test('the language assignment stays deterministic for a fixed seed', () => {
  const first = createSampleFeeds({ now: NOW, seed: SEED })
  const second = createSampleFeeds({ now: NOW, seed: SEED })
  assert.deepEqual(first, second, 'the same seed yields the same labels and copy')
})

test('the Feeds page renders a language label for each labelled post', () => {
  const page = readFileSync(new URL('../src/pages/FeedsPage.jsx', import.meta.url), 'utf8')
  assert.ok(page.includes('{feed.language && ('), 'posts expose their language label')
  assert.ok(page.includes('Written in ${feed.language}'), 'the label names the language')
})

// Each language owns a native author pool, and every name a post (or its
// comments) displays must come from the pool of the language the copy is
// written in. This is the guarantee that a user from a country/language always
// sees their content authored in their own language — a name can never be drawn
// from one language for copy written in another.

test('every language carries a non-empty native author pool', () => {
  for (const entry of LANGUAGES) {
    assert.ok(Array.isArray(entry.authors) && entry.authors.length >= 1, `${entry.name} has authors`)
    const ids = new Set()
    for (const author of entry.authors) {
      assert.equal(typeof author.id, 'string')
      assert.ok(author.id.length > 0, `${entry.name} author has an id`)
      assert.equal(typeof author.name, 'string')
      assert.ok(author.name.trim().length > 0, `${entry.name} author has a name`)
      ids.add(author.id)
    }
    assert.equal(ids.size, entry.authors.length, `${entry.name} author ids are unique`)
  }
})

test('every baseline post is authored by someone from the post’s own language', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  for (const post of posts) {
    const entry = languageByName.get(post.language)
    assert.ok(entry, `"${post.language}" is a known language name`)
    const author = entry.authors.find((candidate) => candidate.id === post.userId)
    assert.ok(author, `"${post.userName}" belongs to the ${post.language} author pool`)
    assert.equal(author.name, post.userName, 'the displayed name matches the language pool')
  }
})

test('every comment is authored by someone from the post’s own language', () => {
  const posts = createSampleFeeds({ now: NOW, seed: SEED })
  for (const post of posts) {
    const entry = languageByName.get(post.language)
    for (const comment of post.comments) {
      const author = entry.authors.find((candidate) => candidate.id === comment.userId)
      assert.ok(author, `comment "${comment.userName}" belongs to the ${post.language} pool`)
      assert.equal(author.name, comment.userName, 'the comment name matches the language pool')
    }
  }
})

test('every auto-created post is authored from its own language', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const post = createSamplePost({ now: NOW, seed })
    const entry = languageByName.get(post.language)
    assert.ok(entry, `"${post.language}" is a known language name`)
    const author = entry.authors.find((candidate) => candidate.id === post.userId)
    assert.ok(author, `"${post.userName}" belongs to the ${post.language} pool`)
    for (const comment of post.comments) {
      assert.ok(
        entry.authors.some((candidate) => candidate.id === comment.userId),
        `comment "${comment.userName}" belongs to the ${post.language} pool`,
      )
    }
  }
})
