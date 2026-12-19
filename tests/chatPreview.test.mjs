import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cacheChatPreviewText,
  chatDisplayName,
  chatListPreview,
  messageSnippet,
  normalizeSnippet,
  peerIdOf,
  resolveLastMessage,
  EMPTY_SNIPPET,
  SNIPPET_MAX,
} from '../src/lib/chatPreview.js'
import { encodeReply } from '../src/lib/chatProtocol.js'
import { encodeCallHistory } from '../src/lib/callHistory.js'
import { normalizeMessageText } from '../src/lib/chatProtocol.js'

const ME = 'user-1'
const PEER = 'user-2'
// Local noon keeps the day arithmetic below stable regardless of the test
// machine's timezone.
const NOW = new Date(2026, 9, 20, 12, 0, 0).getTime()

function chat(overrides = {}) {
  return {
    id: 'chat-1',
    title: 'Shared title',
    type: 'private',
    encrypted: false,
    participant_ids: [ME, PEER],
    participant_names: { [ME]: 'Me', [PEER]: 'Ada Lovelace' },
    messages: [],
    last_message: null,
    last_message_time: null,
    last_message_sender_id: null,
    last_message_type: 'text',
    last_message_encrypted: false,
    ...overrides,
  }
}

function storedLast(text, { sender = PEER, minutesAgo = 2, type = 'text', encrypted = false } = {}) {
  return {
    last_message: text,
    last_message_time: new Date(NOW - minutesAgo * 60000).toISOString(),
    last_message_sender_id: sender,
    last_message_type: type,
    last_message_encrypted: encrypted,
  }
}

test('a contact row shows the contact name, their message and a relative age', () => {
  const preview = chatListPreview(chat(storedLast('See you at six')), ME, NOW)

  assert.equal(preview.name, 'Ada Lovelace')
  assert.equal(preview.snippet, 'See you at six')
  assert.equal(preview.timeLabel, '2m ago')
  assert.equal(preview.sentByViewer, false)
  assert.equal(preview.hasHistory, true)
})

test('the row is named from the viewer\u2019s perspective', () => {
  assert.equal(chatDisplayName(chat(), ME), 'Ada Lovelace')
  assert.equal(chatDisplayName(chat(), PEER), 'Me')
  assert.equal(peerIdOf(chat(), ME), PEER)
  // Groups (or chats recorded before participant names existed) keep the title.
  assert.equal(chatDisplayName(chat({ participant_ids: [ME, PEER, 'user-3'], participant_names: null }), ME), 'Shared title')
})

test('the viewer\u2019s own last message is marked as theirs', () => {
  const preview = chatListPreview(chat(storedLast('On my way', { sender: ME })), ME, NOW)

  assert.equal(preview.sentByViewer, true)
  assert.equal(preview.snippet, 'On my way')
})

test('a very long message is truncated to fit the row and ends with an ellipsis', () => {
  const preview = chatListPreview(chat(storedLast('x'.repeat(400))), ME, NOW)

  assert.equal(preview.snippet, `${'x'.repeat(SNIPPET_MAX)}\u2026`)
  assert.equal(preview.snippet.length, SNIPPET_MAX + 1)
})

test('a message at the limit is left untouched', () => {
  const exact = 'y'.repeat(SNIPPET_MAX)
  assert.equal(chatListPreview(chat(storedLast(exact)), ME, NOW).snippet, exact)
})

test('multi-line content collapses to a single readable line', () => {
  assert.equal(normalizeSnippet('  hello\n\n  world  '), 'hello world')
  assert.equal(chatListPreview(chat(storedLast('line one\nline two')), ME, NOW).snippet, 'line one line two')
})

test('legacy message fields resolve to readable text before encrypted metadata', () => {
  assert.equal(normalizeMessageText({ body: 'Historical body' }), 'Historical body')
  assert.equal(normalizeMessageText({ content: 'Historical content' }), 'Historical content')
  assert.equal(normalizeMessageText({ text: 'Historical text' }), 'Historical text')
  assert.equal(normalizeMessageText({ message: 'Historical message' }), 'Historical message')
  assert.equal(normalizeMessageText({ plaintext: 'Historical plaintext' }), 'Historical plaintext')
  assert.equal(normalizeMessageText({ decryptedContent: 'Recovered text' }), 'Recovered text')
  assert.equal(normalizeMessageText({ data: { text: 'Data text' } }), 'Data text')
  assert.equal(normalizeMessageText({ payload: { body: 'Payload body' } }), 'Payload body')
  assert.equal(normalizeMessageText({ encrypted: true, content: 'ciphertext-noise' }), '')
})

test('a contact with no history keeps the empty state instead of a stale preview', () => {
  const preview = chatListPreview(chat(), ME, NOW)

  assert.equal(preview.snippet, EMPTY_SNIPPET)
  assert.equal(preview.hasHistory, false)
  assert.equal(preview.timeLabel, '')
})

test('an attachment with no caption is described rather than shown as blank', () => {
  const preview = chatListPreview(chat(storedLast('', { type: 'image' })), ME, NOW)

  assert.equal(preview.snippet, 'Photo')
  assert.equal(preview.hasHistory, true)
})

test('an unreadable encrypted message stays blank instead of showing a placeholder', () => {
  const preview = chatListPreview(chat(storedLast('', { encrypted: true })), ME, NOW)

  assert.equal(preview.snippet, '')
  assert.equal(preview.hasHistory, true)
  assert.equal(messageSnippet({ content: 'BASE64CIPHERTEXTNOISE', encrypted: true }), '')
})

test('an encrypted message previews its decrypted text once this device has read it', () => {
  const message = {
    id: 'm-enc', sender_id: PEER, content: 'ciphertext-noise', type: 'text', encrypted: true,
    created_at: new Date(NOW - 60000).toISOString(),
  }
  const target = chat({
    messages: [message],
    last_message: '', last_message_time: message.created_at,
    last_message_sender_id: PEER, last_message_type: 'text', last_message_encrypted: true,
  })

  assert.equal(chatListPreview(target, ME, NOW).snippet, '')
  assert.equal(cacheChatPreviewText('chat-1', message, 'Meet me at noon'), true)
  assert.equal(chatListPreview(target, ME, NOW).snippet, 'Meet me at noon')
  // Re-caching the same body is a no-op so it never announces a phantom update.
  assert.equal(cacheChatPreviewText('chat-1', message, 'Meet me at noon'), false)
})

test('an encrypted attachment with no readable body falls back to its media label', () => {
  const target = chat({
    messages: [{ id: 'm-img', sender_id: PEER, content: '', type: 'image', encrypted: true, created_at: new Date(NOW - 60000).toISOString() }],
  })

  assert.equal(chatListPreview(target, ME, NOW).snippet, 'Photo')
})

test('reactions and receipts never become the preview; the last real message is used', () => {
  const preview = chatListPreview(chat({
    messages: [
      { id: 'm1', sender_id: PEER, content: 'Are you around?', type: 'text', created_at: new Date(NOW - 5 * 60000).toISOString() },
      { id: 'm2', sender_id: PEER, content: '{"messageId":"m1","emoji":"\ud83d\udc4d","active":true}', type: 'reaction', created_at: new Date(NOW - 60000).toISOString() },
      { id: 'm3', sender_id: ME, content: '{"messageIds":["m1"],"status":"read"}', type: 'receipt', created_at: new Date(NOW - 30000).toISOString() },
    ],
  }), ME, NOW)

  assert.equal(preview.snippet, 'Are you around?')
  assert.equal(preview.sentByViewer, false)
  assert.equal(preview.timeLabel, '5m ago')
})

test('a reply-encoded message previews its readable text', () => {
  const content = encodeReply('Sure thing', { id: 'm1', content: 'Can you confirm?' })
  assert.equal(chatListPreview(chat(storedLast(content)), ME, NOW).snippet, 'Sure thing')
})

test('the stored summary wins over an older cached thread', () => {
  const target = chat({
    ...storedLast('newest'),
    messages: [{ id: 'old', sender_id: PEER, content: 'oldest', type: 'text', created_at: '2000-01-01T00:00:00.000Z' }],
  })

  assert.equal(resolveLastMessage(target).content, 'newest')
})

test('an invalid timestamp yields no age label instead of a broken one', () => {
  const preview = chatListPreview(chat(storedLast('hello', { minutesAgo: 0 }) ), ME, NOW)
  assert.equal(preview.timeLabel, 'now')

  const broken = chatListPreview(chat({ last_message: 'hello', last_message_time: 'not-a-date' }), ME, NOW)
  assert.equal(broken.timeLabel, '')
  assert.equal(broken.snippet, 'hello')
})

test('a missed call previews as a missed call from the viewer\u2019s side', () => {
  const content = encodeCallHistory({ callId: 'call-9', kind: 'video', outcome: 'missed', duration: 0, callerId: PEER, endedAt: new Date(NOW - 60000).toISOString() })
  const preview = chatListPreview(chat(storedLast(content, { type: 'call' })), ME, NOW)

  assert.equal(preview.snippet, 'Missed video call')
  assert.equal(preview.hasHistory, true)
  // A call row already carries its own direction, so it never gets the "You:" prefix.
  assert.equal(preview.sentByViewer, false)
})

test('an outgoing call the viewer placed previews from their perspective', () => {
  const content = encodeCallHistory({ callId: 'call-10', kind: 'voice', outcome: 'missed', duration: 0, callerId: ME, endedAt: new Date(NOW - 60000).toISOString() })
  const preview = chatListPreview(chat(storedLast(content, { type: 'call' })), ME, NOW)

  assert.equal(preview.snippet, 'No answer')
  assert.equal(preview.sentByViewer, false)
})

test('a resident call row (never summarised) still previews correctly', () => {
  const content = encodeCallHistory({ callId: 'call-11', kind: 'voice', outcome: 'completed', duration: 65, callerId: PEER, endedAt: new Date(NOW - 60000).toISOString() })
  const target = chat({
    messages: [{ id: 'call-11', sender_id: PEER, content, type: 'call', created_at: new Date(NOW - 60000).toISOString() }],
  })

  assert.equal(chatListPreview(target, ME, NOW).snippet, 'Incoming voice call · 1:05')
})

test('a malformed call body falls back to the generic call label', () => {
  const preview = chatListPreview(chat(storedLast('{"v":2,"outcome":"missed"}', { type: 'call' })), ME, NOW)

  assert.equal(preview.snippet, 'Call')
})

test('a conversation row names the day the conversation began', () => {
  const day = (date) => chatListPreview(chat({ created_at: date.toISOString() }), ME, NOW).initiatedDay

  assert.equal(day(new Date(2026, 9, 20, 8, 0, 0)), 'Today')
  assert.equal(day(new Date(2026, 9, 19, 8, 0, 0)), 'Yesterday')
  assert.equal(day(new Date(2026, 9, 17)), 'Saturday')
  assert.equal(day(new Date(2026, 8, 5)), 'September')
  assert.equal(day(new Date(2025, 8, 15)), '2025')
})

test('a conversation without a creation date shows no started label', () => {
  assert.equal(chatListPreview(chat(), ME, NOW).initiatedDay, '')
  assert.equal(chatListPreview(chat({ created_at: 'not-a-date' }), ME, NOW).initiatedDay, '')
})
