import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const sourceOf = (relativePath) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8')

test('the shared chat sound controller unlocks, mutes and synthesizes pop and typing sounds', () => {
  const source = sourceOf('../src/lib/chatSounds.ts')
  assert.match(source, /unlockAudio/)
  assert.match(source, /setMuted/)
  assert.match(source, /playSentPopSound/)
  assert.match(source, /typingCooldownMs\s*=\s*3000/)
  assert.match(source, /playTypingSound/)
  assert.match(source, /createOscillator/)
  assert.match(source, /createBiquadFilter/)
})

test('typing broadcast suppresses self, stale and initial-quiet events', () => {
  const source = sourceOf('../src/hooks/useTypingBroadcast.ts')
  assert.match(source, /chat:\$\{conversationId\}:typing/)
  assert.match(source, /broadcast:\s*\{\s*self:\s*false/)
  assert.match(source, /userId === String\(currentUserId\)/)
  assert.match(source, /sentAt < subscribedAtRef\.current/)
  assert.match(source, /Date\.now\(\) - subscribedAtRef\.current < initialQuietMs/)
  assert.match(source, /staleAfterMs/)
  assert.match(source, /heartbeatMs/)
  assert.match(source, /idleMs/)
  assert.match(source, /realtime\.removeChannel/)
})

test('chat composer and thread wire typing and outgoing pop feedback', () => {
  const input = sourceOf('../src/components/chat/MessageInput.jsx')
  const chat = sourceOf('../src/components/chat/ChatView.jsx')
  const indicator = sourceOf('../src/components/chat/TypingIndicator.jsx')
  assert.match(input, /onTypingChange/)
  assert.match(input, /chatSounds\.unlockAudio/)
  assert.match(chat, /useTypingBroadcast/)
  assert.match(chat, /stopTyping/)
  assert.match(chat, /chatSounds\.playSentPopSound/)
  assert.match(chat, /<TypingIndicator/)
  assert.match(indicator, /is typing/)
  assert.match(indicator, /animate-bounce/)
})
