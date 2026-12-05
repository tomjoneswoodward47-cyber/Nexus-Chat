// Persistent history for the built-in sample feed. When the live database feed
// is unavailable the Feeds page shows sample posts; this module keeps those
// posts in localStorage so every auto-created post stays attached to the feed
// across refreshes and sessions (append-only — posts are never dropped).
//
// The storage backend is injectable so the pure logic can be unit tested with a
// fake storage in Node, and every access is wrapped so a missing, disabled or
// full storage never breaks the page.

import {
  SAMPLE_FEED_DAYS,
  SAMPLE_FEED_MAX_PER_DAY,
  SAMPLE_FEED_RECENT_DAYS,
  createSampleFeeds,
  createSamplePost,
} from '../data/sampleFeeds.js'

// v3: sample authors are now drawn from the post's own language, so the key is
// bumped to retire any previously cached history whose posts paired a name in
// one language with copy in another, and seed a consistently named baseline.
export const SAMPLE_HISTORY_KEY = 'nexus.sample-feed-history.v3'

// Hard ceiling on how many sample posts are ever persisted. The rolling
// baseline tops out at SAMPLE_FEED_DAYS * SAMPLE_FEED_MAX_PER_DAY posts; the
// headroom absorbs the recent days that silent growth adds before the oldest
// posts are trimmed. This keeps localStorage bounded (the history is otherwise
// append-only and would grow without limit toward the origin quota) while
// leaving the full-year baseline the timeframe filters rely on untouched.
export const SAMPLE_HISTORY_MAX_POSTS = (SAMPLE_FEED_DAYS + SAMPLE_FEED_RECENT_DAYS) * SAMPLE_FEED_MAX_PER_DAY

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // Access can throw in privacy modes; treat as "no storage".
    return null
  }
}

function byNewestFirst(a, b) {
  return new Date(b?.createdAt).getTime() - new Date(a?.createdAt).getTime()
}

// Trims the history to the newest SAMPLE_HISTORY_MAX_POSTS entries, so the
// persisted payload — and everything read back from it — stays bounded.
function capSampleHistory(posts) {
  if (!Array.isArray(posts) || posts.length <= SAMPLE_HISTORY_MAX_POSTS) return posts
  return [...posts].sort(byNewestFirst).slice(0, SAMPLE_HISTORY_MAX_POSTS)
}

// Repairs a single persisted post into a shape the feed can always render.
// A post that carries a usable id and a parseable createdAt is kept and is
// given back any field the renderer expects (arrays, objects, status), so a
// partially written or older-version entry never renders as a broken card and
// never crashes the list. Entries with no recoverable identity are dropped —
// they cannot be de-duplicated or rendered.
function normalizeSamplePost(entry) {
  if (!entry || typeof entry !== 'object') return null
  const id = typeof entry.id === 'string' && entry.id ? entry.id : null
  const createdAt = entry.createdAt
  if (!id || !createdAt || Number.isNaN(new Date(createdAt).getTime())) return null
  return {
    ...entry,
    id,
    createdAt,
    updatedAt: entry.updatedAt ?? createdAt,
    userId: typeof entry.userId === 'string' ? entry.userId : '',
    userName: typeof entry.userName === 'string' ? entry.userName : '',
    userAvatar: entry.userAvatar ?? null,
    content: typeof entry.content === 'string' ? entry.content : '',
    media: Array.isArray(entry.media) ? entry.media : [],
    status: entry.status ?? 'active',
    reactions: entry.reactions && typeof entry.reactions === 'object' ? entry.reactions : {},
    reactedBy: entry.reactedBy && typeof entry.reactedBy === 'object' ? entry.reactedBy : {},
    comments: Array.isArray(entry.comments) ? entry.comments : [],
    sample: true,
  }
}

// Reads the persisted sample history, returning null when there is nothing
// valid to restore (missing, empty or corrupted) so the caller can seed a fresh
// baseline instead. Surviving posts are repaired so no valid entry is ever
// dropped for a cosmetic defect.
export function readSampleHistory(storage = defaultStorage()) {
  if (!storage) return null
  try {
    const raw = storage.getItem(SAMPLE_HISTORY_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.length) return null
    const restored = parsed.map(normalizeSamplePost).filter(Boolean)
    if (!restored.length) return null
    return capSampleHistory(restored)
  } catch {
    // Corrupted payload: fall back to a fresh baseline.
  }
  return null
}

// Persists the sample history. Failures (quota exceeded, storage disabled) are
// swallowed because losing persistence must never break rendering.
export function writeSampleHistory(posts, storage = defaultStorage()) {
  if (!storage || !Array.isArray(posts)) return
  try {
    storage.setItem(SAMPLE_HISTORY_KEY, JSON.stringify(capSampleHistory(posts)))
  } catch {
    // Ignore write failures — the feed still renders from in-memory state.
  }
}

// Returns the history to display: the persisted posts when present, otherwise a
// freshly generated baseline spanning the rolling history window to now. A
// freshly generated baseline is written straight back so its posts (and every
// post later grown onto it) stay stable across reloads.
export function loadSampleHistory({ now = Date.now(), seed = now } = {}, storage = defaultStorage()) {
  const existing = readSampleHistory(storage)
  if (existing) return existing
  const seeded = createSampleFeeds({ now, seed })
  writeSampleHistory(seeded, storage)
  return seeded
}

// Prepends one freshly auto-created post, keeps the list newest-first and trims
// the oldest posts once the persistence ceiling is reached. A duplicate id is
// skipped rather than inserted twice, so the history stays unique.
export function appendSamplePost(history, { now = Date.now(), seed = now } = {}) {
  const list = Array.isArray(history) ? history : []
  const post = createSamplePost({ now, seed })
  if (list.some((entry) => entry?.id === post.id)) return list
  return capSampleHistory([post, ...list].sort(byNewestFirst))
}

// Grows the persisted history by one freshly auto-created post without the
// caller ever having to hold it in view — the new post lands in storage only and
// surfaces the next time the feed is loaded (a reload or the Refresh button).
// Returns the updated history so callers can use it if they wish.
export function growSampleHistory({ now = Date.now(), seed = now } = {}, storage = defaultStorage()) {
  const current = readSampleHistory(storage) ?? []
  const next = appendSamplePost(current, { now, seed })
  // appendSamplePost returns the same array only when a duplicate id was
  // skipped; any other result is a newly built list. Comparing the reference
  // (not the length) is what keeps the write correct at the persistence
  // ceiling, where a new post trims an old one and the length is unchanged.
  if (next !== current) writeSampleHistory(next, storage)
  return next
}
