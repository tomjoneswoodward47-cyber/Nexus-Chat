import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SAMPLE_HISTORY_KEY,
  SAMPLE_HISTORY_MAX_POSTS,
  appendSamplePost,
  ensureDailyBatch,
  loadSampleHistory,
  readSampleHistory,
  writeSampleHistory,
} from '../src/lib/sampleFeedHistory.js'
import { createDailyBatch, dailyBatchKey } from '../src/data/sampleFeeds.js'

const NOW = Date.UTC(2026, 0, 15, 12, 0, 0)

function makeStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
    _map: map,
  }
}

test('a fresh load regenerates the deterministic base', () => {
  const storage = makeStorage()
  const first = loadSampleHistory({ now: NOW }, storage)
  const second = loadSampleHistory({ now: NOW }, makeStorage())
  assert.ok(first.length > 3000)
  assert.deepEqual(first.map((p) => p.id), second.map((p) => p.id))
  // Nothing is written just by loading.
  assert.equal(readSampleHistory(storage), null)
})

test('writeSampleHistory persists a bounded overlay and reads it back', () => {
  const storage = makeStorage()
  const posts = Array.from({ length: SAMPLE_HISTORY_MAX_POSTS + 30 }, (_, i) => ({ id: `p${i}` }))
  writeSampleHistory(posts, storage)
  const saved = readSampleHistory(storage)
  assert.equal(saved.length, SAMPLE_HISTORY_MAX_POSTS)
  assert.equal(storage._map.get(SAMPLE_HISTORY_KEY)[0], '[')
})

test('the persisted overlay is merged back over the regenerated base', () => {
  const storage = makeStorage()
  const base = loadSampleHistory({ now: NOW }, makeStorage())
  const target = base[3]
  writeSampleHistory([{ ...target, content: 'edited on this device', edited: true }], storage)

  const merged = loadSampleHistory({ now: NOW }, storage)
  assert.equal(merged.length, base.length)
  const found = merged.find((post) => post.id === target.id)
  assert.equal(found.content, 'edited on this device')
  assert.equal(found.edited, true)
})

test('a local post that is not part of the base survives a reload', () => {
  const storage = makeStorage()
  const mine = { id: 'sample-user-mine', createdAt: new Date(NOW).toISOString(), comments: [] }
  writeSampleHistory([mine], storage)
  const merged = loadSampleHistory({ now: NOW }, storage)
  assert.equal(merged[0].id, 'sample-user-mine')
})

test('appendSamplePost prepends and bounds the list', () => {
  const list = appendSamplePost([{ id: 'old' }], { now: NOW, seed: 1 })
  assert.equal(list[0].id.startsWith('sample-user-'), true)
  assert.equal(list.length, 2)
})

test('ensureDailyBatch is idempotent for a fixed day', () => {
  const key = dailyBatchKey(NOW)
  const withoutToday = createDailyBatch('2026-01-14', { now: NOW })
  const ensured = ensureDailyBatch(withoutToday, { now: NOW })
  assert.equal(ensured.length, withoutToday.length + createDailyBatch(key, { now: NOW }).length)
  // Running it again changes nothing and returns the same reference.
  assert.equal(ensureDailyBatch(ensured, { now: NOW }), ensured)
})
