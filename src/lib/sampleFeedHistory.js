// Persistent history for the built-in sample feed. When the live database feed
// is unavailable the Feeds page shows sample posts; this module keeps those
// posts in localStorage so every auto-created post stays attached to the feed
// across refreshes and sessions (append-only — posts are never dropped).
//
// The storage backend is injectable so the pure logic can be unit tested with a
// fake storage in Node, and every access is wrapped so a missing, disabled or
// full storage never breaks the page.

import { createSampleFeeds, createSamplePost } from '../data/sampleFeeds.js'

// v2: the sample feed gained multi-language copy and language labels, so the
// key is bumped to retire any previously cached single-language history and
// seed the new labelled baseline on the next load.
export const SAMPLE_HISTORY_KEY = 'nexus.sample-feed-history.v2'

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

// Reads the persisted sample history, returning null when there is nothing
// valid to restore (missing, empty or corrupted) so the caller can seed a fresh
// baseline instead.
export function readSampleHistory(storage = defaultStorage()) {
  if (!storage) return null
  try {
    const raw = storage.getItem(SAMPLE_HISTORY_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length) return parsed.filter(Boolean)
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
    storage.setItem(SAMPLE_HISTORY_KEY, JSON.stringify(posts))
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

// Prepends one freshly auto-created post, preserving every existing post, and
// keeps the list newest-first. A duplicate id is skipped rather than inserted
// twice, so the history stays append-only and unique.
export function appendSamplePost(history, { now = Date.now(), seed = now } = {}) {
  const list = Array.isArray(history) ? history : []
  const post = createSamplePost({ now, seed })
  if (list.some((entry) => entry?.id === post.id)) return list
  return [post, ...list].sort(byNewestFirst)
}

// Grows the persisted history by one freshly auto-created post without the
// caller ever having to hold it in view — the new post lands in storage only and
// surfaces the next time the feed is loaded (a reload or the Refresh button).
// Returns the updated history so callers can use it if they wish.
export function growSampleHistory({ now = Date.now(), seed = now } = {}, storage = defaultStorage()) {
  const current = readSampleHistory(storage) ?? []
  const next = appendSamplePost(current, { now, seed })
  if (next.length !== current.length) writeSampleHistory(next, storage)
  return next
}
