import { createSampleFeeds, createSamplePost } from '../data/sampleFeeds.js'

export const SAMPLE_HISTORY_KEY = 'nexus.sample-feed-history.v4'
export const SAMPLE_HISTORY_MAX_POSTS = 120

function defaultStorage() {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

export function readSampleHistory(storage = defaultStorage()) {
  if (!storage) return null
  try {
    const parsed = JSON.parse(storage.getItem(SAMPLE_HISTORY_KEY) || 'null')
    return Array.isArray(parsed) ? parsed : null
  } catch { return null }
}

export function writeSampleHistory(posts, storage = defaultStorage()) {
  if (!storage || !Array.isArray(posts)) return
  try {
    storage.setItem(SAMPLE_HISTORY_KEY, JSON.stringify(posts.slice(0, SAMPLE_HISTORY_MAX_POSTS)))
  } catch {
    return
  }
}

export function loadSampleHistory({ now = Date.now(), seed = now } = {}, storage = defaultStorage()) {
  const existing = readSampleHistory(storage)
  if (existing?.length) return existing
  const posts = createSampleFeeds({ now, seed })
  writeSampleHistory(posts, storage)
  return posts
}

export function appendSamplePost(history, { now = Date.now(), seed = now } = {}) {
  const posts = Array.isArray(history) ? history : []
  return [createSamplePost({ now, seed }), ...posts].slice(0, SAMPLE_HISTORY_MAX_POSTS)
}

export function growSampleHistory({ now = Date.now(), seed = now } = {}, storage = defaultStorage()) {
  const history = readSampleHistory(storage) || loadSampleHistory({ now, seed }, storage)
  writeSampleHistory(appendSamplePost(history, { now, seed }), storage)
}
