import { createDailyBatch, createSampleFeeds, createSamplePost, dailyBatchKey } from '../data/sampleFeeds.js'
import { mergeFeedPosts } from './feedCache.js'

// The reader's own overlay on top of the generated community feed.
//
// The 2-year base is regenerated deterministically on every load, so the whole
// history never has to be stored. Only a bounded, most-recent slice is persisted
// — enough to keep the reader's own posts, edits, reactions and comments — and
// is merged back over the freshly generated base by post id.

export const SAMPLE_HISTORY_KEY = 'nexus.sample-feed-history.v5'
export const SAMPLE_HISTORY_MAX_POSTS = 120

function defaultStorage() {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

/** The persisted overlay, or null when there is nothing stored. */
export function readSampleHistory(storage = defaultStorage()) {
  if (!storage) return null
  try {
    const parsed = JSON.parse(storage.getItem(SAMPLE_HISTORY_KEY) || 'null')
    return Array.isArray(parsed) ? parsed : null
  } catch { return null }
}

/** Persists a bounded slice of the current feed (the overlay). */
export function writeSampleHistory(posts, storage = defaultStorage()) {
  if (!storage || !Array.isArray(posts)) return
  try {
    storage.setItem(SAMPLE_HISTORY_KEY, JSON.stringify(posts.slice(0, SAMPLE_HISTORY_MAX_POSTS)))
  } catch {
    return
  }
}

/**
 * The generated 2-year base with the persisted overlay merged back over it, so
 * the reader's own posts and edits survive a reload while the rest of the
 * community is regenerated identically each time.
 */
export function loadSampleHistory({ now = Date.now() } = {}, storage = defaultStorage()) {
  const base = createSampleFeeds({ now })
  const saved = readSampleHistory(storage)
  if (!saved?.length) return base
  return mergeFeedPosts(base, saved)
}

/** Prepends one fresh post (used when the reader publishes in preview mode). */
export function appendSamplePost(history, { now = Date.now(), seed = now } = {}) {
  const posts = Array.isArray(history) ? history : []
  return [createSamplePost({ now, seed }), ...posts].slice(0, SAMPLE_HISTORY_MAX_POSTS)
}

/**
 * Idempotently ensures today's generated batch is present. If the day already
 * has its posts this returns the list untouched, so re-running it — on mount,
 * on a timer, or across reloads — never duplicates the day's 4–5 posts.
 */
export function ensureDailyBatch(history, { now = Date.now() } = {}) {
  const posts = Array.isArray(history) ? history : []
  const prefix = `sample-${dailyBatchKey(now)}-`
  if (posts.some((post) => typeof post?.id === 'string' && post.id.startsWith(prefix))) return posts
  return mergeFeedPosts(posts, createDailyBatch(dailyBatchKey(now), { now }))
}
