import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Contract guards for the "instant chat render" fix: the chat page must paint
// the stored messages on its first frame instead of blocking on a network fetch.

const sourceOf = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), 'utf8')

test('the chat page seeds its first render from the on-device cache', () => {
  const page = sourceOf('../src/pages/ChatPage.jsx')
  // Initial state comes straight from the synchronous cache read, so an opened
  // thread paints its stored messages immediately and only a cache miss shows
  // the loading state.
  assert.match(page, /useState\(\(\) => getCachedChat\(chatId\)\)/)
  assert.match(page, /useState\(\(\) => !getCachedChat\(chatId\)\)/)
  // On navigation the cached thread is re-seeded before the network refresh
  // runs, removing the "Loading chat…" spinner for known conversations.
  assert.match(page, /const cached = getCachedChat\(chatId\)/)
  assert.match(page, /setChat\(cached\)/)
  assert.match(page, /syncChat\(!cached\)/)
})

test('the persistence layer exposes a synchronous cached-thread reader', () => {
  const persistence = sourceOf('../src/lib/persistence.js')
  assert.match(persistence, /export function getCachedChat\(chatId\)/)
})

test('ChatView initialises its message list from the chat it was handed', () => {
  const chatView = sourceOf('../src/components/chat/ChatView.jsx')
  assert.match(chatView, /useState\(chat\?\.messages \|\| \[\]\)/)
})
