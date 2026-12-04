// Persistent history for the built-in sample feed. When the live database feed
// is unavailable the Feeds page shows sample posts; this module keeps those
// posts in localStorage so every auto-created post stays attached to the feed
// across refreshes and sessions (append-only — posts are never dropped).
//
// The storage backend is injectable so the pure logic can be unit tested with a
// fake storage in Node, and every access is wrapped so a missing, disabled or
// full storage never breaks the page.

import { createSampleFeeds, createSamplePost } from '../data/sampleFeeds.js'

export const SAMPLE_HISTORY_KEY = 'nexus.sample-feed-history.v1'

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // Access can throw in privacy modes; treat as "no storage".
    return null
  }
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
// freshly generated baseline of SAMPLE_FEED_COUNT posts spanning 23 January
// 2024 to now.
export function loadSampleHistory({ now = Date.now(), seed = now } = {}, storage = defaultStorage()) {
  return readSampleHistory(storage) ?? createSampleFeeds({ now, seed })
}

// Prepends one freshly auto-created post, preserving every existing post. A
// duplicate id (vanishingly unlikely, but possible) is skipped rather than
// inserted twice, so the history stays append-only and unique.
export function appendSamplePost(history, { now = Date.now(), seed = now } = {}) {
  const list = Array.isArray(history) ? history : []
  const post = createSamplePost({ now, seed })
  if (list.some((entry) => entry?.id === post.id)) return list
  return [post, ...list]
}
