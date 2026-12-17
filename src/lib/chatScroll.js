// Chat auto-scroll helpers. The message list owns its own scrolling, and the
// composer below it must stay put when the mobile keyboard opens, so the only
// question auto-scroll has to answer is "is the reader at the bottom?". Keeping
// that decision pure makes the behaviour unit-testable without a DOM, and keeps
// the component's scroll code to a single scrollTop write.

// Pixels from the end of the list that still count as "at the bottom". Absorbs
// sub-pixel layout rounding and momentum-scroll slack so a reader who is
// visually at the end is not treated as having scrolled up.
export const SCROLL_PIN_THRESHOLD = 48

/**
 * True when a scroll container is parked at (or within the threshold of) its
 * end, so a new message or a keyboard resize may re-pin it to the bottom.
 * Missing fields default to 0, so an unmeasured container reads as empty and
 * therefore pinned — the same as an empty thread.
 *
 * @param {{ scrollHeight?: number, scrollTop?: number, clientHeight?: number }} box
 */
export function isPinnedToBottom({ scrollHeight = 0, scrollTop = 0, clientHeight = 0 } = {}) {
  return scrollHeight - scrollTop - clientHeight <= SCROLL_PIN_THRESHOLD
}

export function chatScrollKey(chatId, userId) {
  const chat = String(chatId || '').trim()
  const user = String(userId || '').trim()
  if (!chat || !user) return ''
  return `nexus-chat-scroll:${user}:${chat}`
}

export function readChatScrollPosition(chatId, userId, storage = globalThis.sessionStorage) {
  const key = chatScrollKey(chatId, userId)
  if (!key) return null
  try {
    const raw = storage?.getItem(key)
    if (raw == null || raw === '') return null
    const value = Number(raw)
    return Number.isFinite(value) && value >= 0 ? value : null
  } catch {
    return null
  }
}

export function writeChatScrollPosition(chatId, userId, scrollTop, storage = globalThis.sessionStorage) {
  const key = chatScrollKey(chatId, userId)
  if (!key) return false
  try {
    const value = Math.max(0, Number(scrollTop) || 0)
    storage?.setItem(key, String(value))
    return true
  } catch {
    return false
  }
}
