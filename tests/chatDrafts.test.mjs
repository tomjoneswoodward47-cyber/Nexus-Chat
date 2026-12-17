import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAT_DRAFT_LIMIT,
  chatDraftKey,
  clearChatDraft,
  readChatDraft,
  writeChatDraft,
} from '../src/lib/chatDrafts.js'

function createMemoryStorage() {
  const values = new Map()
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null },
    setItem(key, value) { values.set(key, String(value)) },
    removeItem(key) { values.delete(key) },
  }
}

test('chat drafts are namespaced by account and conversation', () => {
  assert.equal(chatDraftKey('chat-1', 'user-1'), 'nexus-chat-draft:user-1:chat-1')
  assert.equal(chatDraftKey('', 'user-1'), '')
  assert.equal(chatDraftKey('chat-1', ''), '')
})

test('a draft persists across remounts and remains isolated per chat', () => {
  const storage = createMemoryStorage()
  assert.equal(writeChatDraft('chat-1', 'user-1', 'Hello Ada', storage), true)
  assert.equal(writeChatDraft('chat-2', 'user-1', 'Other draft', storage), true)
  assert.equal(readChatDraft('chat-1', 'user-1', storage), 'Hello Ada')
  assert.equal(readChatDraft('chat-2', 'user-1', storage), 'Other draft')
  assert.equal(readChatDraft('chat-1', 'user-2', storage), '')
})

test('sending or clearing removes the matching draft', () => {
  const storage = createMemoryStorage()
  writeChatDraft('chat-1', 'user-1', 'Unsent', storage)
  clearChatDraft('chat-1', 'user-1', storage)
  assert.equal(readChatDraft('chat-1', 'user-1', storage), '')
})

test('draft reads and writes enforce the message limit', () => {
  const storage = createMemoryStorage()
  writeChatDraft('chat-1', 'user-1', 'x'.repeat(CHAT_DRAFT_LIMIT + 500), storage)
  assert.equal(readChatDraft('chat-1', 'user-1', storage).length, CHAT_DRAFT_LIMIT)
})
