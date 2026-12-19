// Pure helpers that turn a chat row into the contact-list preview: the contact's
// name, a one-line snippet of the most recent message sent to the viewer, and a
// relative age. Kept free of React/Supabase imports so the browser bundle and
// the Node test runner can both load it directly (see lib/relativeTime.js).

import { decodeContent, normalizeMessageText } from './chatProtocol.js'
import { callHistorySnippet } from './callHistory.js'
import { formatChatTimestamp, formatConversationDay } from './relativeTime.js'

// Long messages are clipped before they reach the DOM; the row also relies on
// CSS `truncate`, which narrows further on small screens.
export const SNIPPET_MAX = 160
export const EMPTY_SNIPPET = 'No messages yet'
// Fallback for an encrypted message we could not read on this device.
export const ENCRYPTED_SNIPPET = ''

// Media and attachment rows carry no readable body, so they get a label instead.
const TYPE_LABELS = {
  image: 'Photo',
  video: 'Video',
  voice: 'Voice message',
  sticker: 'Sticker',
  document: 'Document',
  file: 'Attachment',
  call: 'Call',
}

// chatId -> { key, text }: the newest message's plaintext once this device has
// decrypted it. The open thread fills this in as it decrypts; the contact list
// reads it back so a readable preview replaces the placeholder. Best-effort by
// design — a chat that was never opened stays on the fallback label.
const decryptedPreviews = new Map()

// Identifies a message for the preview cache. Resident rows have a stable id;
// the persisted summary only carries a timestamp, which is unique enough per chat.
function previewIdentity(message) {
  if (!message) return null
  if (message.id != null) return String(message.id)
  if (message.created_at) return String(message.created_at)
  return null
}

// Records a decrypted body for the given chat's newest message. Returns whether
// anything changed so the caller only announces a real update.
export function cacheChatPreviewText(chatId, message, text) {
  const id = chatId == null ? null : String(chatId)
  const key = previewIdentity(message)
  const value = normalizeSnippet(text)
  if (!id || !key || !value) return false
  const current = decryptedPreviews.get(id)
  if (current && current.key === key && current.text === value) return false
  decryptedPreviews.set(id, { key, text: value })
  return true
}

export function peerIdOf(chat, myId) {
  const ids = (chat?.participant_ids || []).map(String).filter((id) => id !== String(myId || ''))
  return ids.length === 1 ? ids[0] : null
}

// Resolves the conversation name from the viewer's perspective: a 1:1 chat is
// shown as the *other* participant. Falls back to the stored title for groups
// or chats created before participant names were recorded.
export function chatDisplayName(chat, viewerId) {
  const names = chat?.participant_names
  const peerId = peerIdOf(chat, viewerId)
  if (peerId && names && names[peerId]) return names[peerId]
  return chat?.title || 'Chat'
}

// Reactions and receipts ride the message stream as protocol control rows: they
// are real messages, but they must never become a conversation preview.
export function isPreviewableMessage(message) {
  return Boolean(message) && message.type !== 'reaction' && message.type !== 'receipt'
}

// Collapses runs of whitespace so a multi-line message stays on one readable line.
export function normalizeSnippet(text) {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
}

export function truncateSnippet(text, max = SNIPPET_MAX) {
  const value = normalizeSnippet(text)
  if (value.length <= max) return value
  return `${value.slice(0, max).trimEnd()}…`
}

// The readable body of a message: decoded text, or a label for media that has
// no caption. An encrypted body is shown as its decrypted plaintext when this
// device has already read it, otherwise a media label or the lock fallback —
// ciphertext is never shown.
export function messageSnippet(message, chatId, viewerId) {
  if (!message) return ''
  // A call row carries JSON call metadata rather than text; render it as a
  // "Missed voice call" / "Outgoing video call" line from the viewer's side.
  if (message.type === 'call') return callHistorySnippet(message.content, viewerId)
  const plaintext = normalizeMessageText(message)
  if (plaintext) return normalizeSnippet(decodeContent(plaintext).text) || TYPE_LABELS[message.type] || ''
  if (message.encrypted) {
    const key = previewIdentity(message)
    const cached = chatId == null ? null : decryptedPreviews.get(String(chatId))
    if (cached && key && cached.key === key) return cached.text
    return TYPE_LABELS[message.type] || ENCRYPTED_SNIPPET
  }
  const text = normalizeSnippet(decodeContent(message.content).text)
  if (text) return text
  return TYPE_LABELS[message.type] || ''
}

// The message a row should preview: the newest previewable row, preferring the
// resident thread when it is at least as new as the persisted summary (a
// resident row still carries its ciphertext, so the open thread can decrypt it)
// and falling back to the summary when the thread was never loaded.
export function resolveLastMessage(chat) {
  if (!chat) return null
  const messages = Array.isArray(chat.messages) ? chat.messages : []
  let resident = null
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (isPreviewableMessage(messages[index])) { resident = messages[index]; break }
  }
  const summary = (chat.last_message || chat.last_message_time)
    ? {
        content: chat.last_message || '',
        created_at: chat.last_message_time || null,
        sender_id: chat.last_message_sender_id || null,
        type: chat.last_message_type || 'text',
        encrypted: Boolean(chat.last_message_encrypted),
      }
    : null
  if (!resident) return summary
  if (!summary) return resident
  // Ties favour the resident row so an open thread can supply its decrypted text.
  const residentTime = resident.created_at ? Date.parse(resident.created_at) : NaN
  const summaryTime = summary.created_at ? Date.parse(summary.created_at) : NaN
  if (Number.isFinite(summaryTime) && (!Number.isFinite(residentTime) || summaryTime > residentTime)) return summary
  return resident
}

export function chatListPreview(chat, viewerId, now = Date.now()) {
  const last = resolveLastMessage(chat)
  const body = last ? messageSnippet(last, chat?.id, viewerId) : ''
  return {
    name: chatDisplayName(chat, viewerId),
    snippet: body ? truncateSnippet(body) : (last ? '' : EMPTY_SNIPPET),
    hasHistory: Boolean(last),
    // Only the viewer's own messages need a prefix; the row title already names
    // the contact for everything they sent. A call row already reads with its
    // direction ("Outgoing voice call", "No answer"), so it never gets "You: ".
    sentByViewer: Boolean(last?.type !== 'call' && last?.sender_id && viewerId && String(last.sender_id) === String(viewerId)),
    timeLabel: last?.created_at ? formatChatTimestamp(last.created_at, now) : '',
    // The day the conversation itself began (the chat row's creation date),
    // named in full — "Today", "Yesterday", "Tuesday", "March", "2024".
    initiatedDay: chat?.created_at ? formatConversationDay(chat.created_at, now) : '',
  }
}
