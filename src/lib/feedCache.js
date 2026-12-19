// Durable, per-user client cache for the Feeds page.
//
// The cache lets the feed paint instantly from the last known list while the
// live data is revalidated in the background (stale-while-revalidate): an entry
// is "fresh" inside the TTL, still "usable" until the max age, and past that it
// is ignored. Everything here is pure except the two storage accessors, so the
// TTL and merge rules are unit tested directly.

export const FEED_CACHE_VERSION = 1
// Inside this window a cached feed is served without a revalidation fetch.
export const FEED_CACHE_TTL_MS = 5 * 60 * 1000
// Past this window a cached feed is too old to show at all.
export const FEED_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000
// How many posts a cache entry keeps, so a long history never fills storage.
export const FEED_CACHE_MAX_POSTS = 120

/** The storage key for one viewer's feed cache. */
export function feedCacheKey(userId = 'anonymous') {
  return `nexus.feed-cache.v${FEED_CACHE_VERSION}:${userId || 'anonymous'}`
}

function defaultStorage() {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

/** Keeps the first occurrence of each post id, preserving order. */
export function dedupeFeedPostsById(posts) {
  const list = Array.isArray(posts) ? posts : []
  const seen = new Set()
  const unique = []
  for (const post of list) {
    if (!post || post.id == null) continue
    const key = String(post.id)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(post)
  }
  return unique
}

/** Unions two comment lists by id (incoming wins), oldest-first. */
export function mergeFeedCommentList(existing, incoming) {
  const byId = new Map()
  const push = (comment) => {
    if (!comment || comment.id == null) return
    byId.set(String(comment.id), comment)
  }
  for (const comment of Array.isArray(existing) ? existing : []) push(comment)
  for (const comment of Array.isArray(incoming) ? incoming : []) {
    const key = comment && comment.id != null ? String(comment.id) : null
    const previous = key ? byId.get(key) : null
    push(previous ? { ...previous, ...comment } : comment)
  }
  return [...byId.values()].sort(
    (a, b) => new Date(a?.createdAt).getTime() - new Date(b?.createdAt).getTime(),
  )
}

function mergePost(existingPost, incomingPost) {
  if (!existingPost) return incomingPost
  return {
    ...existingPost,
    ...incomingPost,
    comments: mergeFeedCommentList(existingPost.comments, incomingPost.comments),
  }
}

/**
 * Merges two post lists by id, newest-first. An incoming post replaces the
 * existing one (it is the fresher snapshot) but its comments are unioned so a
 * live comment is never dropped by a reload that arrives without it.
 */
export function mergeFeedPosts(existing, incoming) {
  const byId = new Map()
  for (const post of Array.isArray(existing) ? existing : []) {
    if (post?.id == null) continue
    byId.set(String(post.id), post)
  }
  for (const post of Array.isArray(incoming) ? incoming : []) {
    if (post?.id == null) continue
    const key = String(post.id)
    byId.set(key, mergePost(byId.get(key), post))
  }
  return [...byId.values()].sort(
    (a, b) => new Date(b?.createdAt).getTime() - new Date(a?.createdAt).getTime(),
  )
}

/** True while the entry is inside the fresh window (no fetch needed). */
export function isFeedCacheFresh(entry, now = Date.now(), ttl = FEED_CACHE_TTL_MS) {
  if (!entry || !Number.isFinite(entry.savedAt)) return false
  return now - entry.savedAt < ttl
}

/** True while the entry is still old enough to be worth showing. */
export function isFeedCacheUsable(entry, now = Date.now(), maxAge = FEED_CACHE_MAX_AGE_MS) {
  if (!entry || !Number.isFinite(entry.savedAt)) return false
  return now - entry.savedAt < maxAge
}

/** Reads a cache entry, or null when missing/invalid. */
export function readFeedCache(userId, storage = defaultStorage()) {
  if (!storage) return null
  try {
    const parsed = JSON.parse(storage.getItem(feedCacheKey(userId)) || 'null')
    if (!parsed || !Array.isArray(parsed.posts)) return null
    return {
      version: parsed.version || FEED_CACHE_VERSION,
      source: parsed.source || 'live',
      savedAt: Number(parsed.savedAt) || 0,
      posts: parsed.posts,
    }
  } catch {
    return null
  }
}

/** Writes a bounded, deduplicated snapshot for one viewer. */
export function writeFeedCache(userId, posts, { source = 'live', storage = defaultStorage(), now = Date.now() } = {}) {
  if (!storage) return
  try {
    const payload = {
      version: FEED_CACHE_VERSION,
      source,
      savedAt: now,
      posts: dedupeFeedPostsById(posts).slice(0, FEED_CACHE_MAX_POSTS),
    }
    storage.setItem(feedCacheKey(userId), JSON.stringify(payload))
  } catch {
    // A full quota must never break the feed; the generator is the fallback.
  }
}

/** Drops one viewer's cache entry. */
export function clearFeedCache(userId, storage = defaultStorage()) {
  if (!storage) return
  try { storage.removeItem(feedCacheKey(userId)) } catch { /* ignore */ }
}
