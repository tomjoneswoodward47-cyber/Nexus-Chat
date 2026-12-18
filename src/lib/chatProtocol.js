import { REACTION_EMOJIS } from './emoji.js'

const PREFIX = 'nexus:v1:'
// The message reaction set is the shared app-wide reaction set, so chat and the
// feed always offer the same emojis.
export const REACTIONS = REACTION_EMOJIS

export function encodeReply(text, reply) {
  return reply ? PREFIX + JSON.stringify({ kind: 'reply', text, reply: { id: reply.id, preview: reply.content.slice(0, 160) } }) : text
}

export function decodeContent(content) {
  if (typeof content !== 'string' || !content.startsWith(PREFIX)) return { text: content || '' }
  try {
    const value = JSON.parse(content.slice(PREFIX.length))
    if (value.kind === 'reply' && typeof value.text === 'string' && typeof value.reply?.id === 'string') return { text: value.text, reply: value.reply }
  } catch { /* Legacy text remains readable. */ }
  return { text: content }
}

export function normalizeMessageText(message) {
  if (!message || typeof message !== 'object') return ''
  for (const field of ['body', 'content', 'text', 'message', 'plaintext', 'decryptedContent']) {
    if (message.encrypted === true && ['content', 'message'].includes(field)) continue
    const value = message[field]
    if (typeof value === 'string' && value.trim()) return decodeContent(value).text
  }
  if (typeof message.data?.text === 'string' && message.data.text.trim()) return message.data.text
  if (typeof message.payload?.body === 'string' && message.payload.body.trim()) return message.payload.body
  if (typeof message.payload?.text === 'string' && message.payload.text.trim()) return message.payload.text
  for (const field of ['body', 'content', 'text', 'message', 'plaintext', 'decryptedContent']) {
    const value = message[field]
    if (typeof value === 'object' && value !== null) {
      const nested = normalizeMessageText(value)
      if (nested) return nested
    }
  }
  return ''
}

export function reactionContent(messageId, emoji, active) {
  if (!messageId || !REACTIONS.includes(emoji)) throw new Error('Choose a valid message reaction.')
  return JSON.stringify({ messageId, emoji, active: Boolean(active) })
}

// Delivery/read receipts ride the message stream as `type: 'receipt'` rows, the
// same way reactions do, so no schema change is required. `read` supersedes
// `delivered`, and a receipt carries the ids it covers so one row can acknowledge
// a whole batch of messages.
export const RECEIPT_STATUSES = ['delivered', 'read']

export function receiptContent(messageIds, status) {
  if (!RECEIPT_STATUSES.includes(status)) throw new Error('Unsupported receipt status.')
  const ids = [...new Set((Array.isArray(messageIds) ? messageIds : [messageIds]).map(String).filter(Boolean))]
  if (ids.length === 0) throw new Error('A receipt needs at least one message id.')
  return JSON.stringify({ messageIds: ids, status })
}

export function resolveMessages(messages) {
  const reactions = new Map()
  // messageId -> { delivered: Set<readerId>, read: Set<readerId> }
  const receipts = new Map()
  const ordered = [...messages].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)))
  for (const message of ordered) {
    if (message.type === 'reaction') {
      try {
        const event = JSON.parse(message.content)
        if (!REACTIONS.includes(event.emoji) || typeof event.messageId !== 'string' || typeof event.active !== 'boolean') continue
        const key = `${event.messageId}:${message.sender_id}:${event.emoji}`
        reactions.set(key, { ...event, userId: String(message.sender_id) })
      } catch { /* Ignore malformed reaction events. */ }
      continue
    }
    if (message.type === 'receipt') {
      try {
        const event = JSON.parse(message.content)
        if (!RECEIPT_STATUSES.includes(event.status) || !Array.isArray(event.messageIds)) continue
        const reader = String(message.sender_id)
        for (const id of event.messageIds) {
          const key = String(id)
          const entry = receipts.get(key) || { delivered: new Set(), read: new Set() }
          entry[event.status].add(reader)
          receipts.set(key, entry)
        }
      } catch { /* Ignore malformed receipt events. */ }
    }
  }
  return ordered
    .filter(message => message.type !== 'reaction' && message.type !== 'receipt')
    .map(message => {
      const entry = receipts.get(String(message.id))
      const normalizedText = normalizeMessageText(message)
      return {
        ...message,
        ...(normalizedText ? { plaintext: normalizedText, content: normalizedText } : {}),
        reactions: [...reactions.values()].filter(event => event.messageId === message.id && event.active),
        delivered: Boolean(entry && (entry.delivered.size || entry.read.size)),
        read: Boolean(entry && entry.read.size),
      }
    })
}