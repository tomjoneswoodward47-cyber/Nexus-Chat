export const CHAT_DRAFT_LIMIT = 16000

export function chatDraftKey(chatId, userId) {
  const chat = String(chatId || '').trim()
  const user = String(userId || '').trim()
  if (!chat || !user) return ''
  return `nexus-chat-draft:${user}:${chat}`
}

export function readChatDraft(chatId, userId, storage = globalThis.localStorage) {
  const key = chatDraftKey(chatId, userId)
  if (!key) return ''
  try {
    return String(storage?.getItem(key) || '').slice(0, CHAT_DRAFT_LIMIT)
  } catch {
    return ''
  }
}

export function writeChatDraft(chatId, userId, draft, storage = globalThis.localStorage) {
  const key = chatDraftKey(chatId, userId)
  if (!key) return false
  try {
    const value = String(draft || '').slice(0, CHAT_DRAFT_LIMIT)
    if (!value) storage?.removeItem(key)
    else storage?.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function clearChatDraft(chatId, userId, storage = globalThis.localStorage) {
  return writeChatDraft(chatId, userId, '', storage)
}
