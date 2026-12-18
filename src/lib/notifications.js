import { playNotificationTone } from './notification-tones.js'
import { readFromStorageQuick } from './settings-store.js'
import { callHistorySnippet } from './callHistory.js'
import { normalizeMessageText } from './chatProtocol.js'
import {
  getNativeNotificationPermission,
  ensureNativeNotificationPermission,
  isNativeNotificationsAvailable,
  showNativeNotification,
} from './nativeNotifications.js'

// Buttons offered on system/Browser notifications that support them. The
// service worker (`public/sw.js`) handles `notificationclick` for these.
export const NOTIFICATION_ACTIONS = [
  { action: 'open', title: 'Open' },
  { action: 'dismiss', title: 'Dismiss' },
]

// Reads the sound preferences once so in-app and system notifications stay in
// sync with the settings panel: silence is respected and the chosen tone plays
// at the configured volume.
export function resolveNotificationPreferences() {
  return {
    sound: readFromStorageQuick('notificationSound', true) !== false,
    tone: readFromStorageQuick('notificationTone', 'chime'),
    volume: readFromStorageQuick('notificationVolume', 0.5),
  }
}

// Builds the title/preview pair shown in every notification surface (in-app
// stack, browser notification, mobile system tray) so the copy is identical
// everywhere. Attachments name their file when one is available.
export function buildMessageNotification(row, senderName) {
  const type = row?.type || 'text'
  let preview
  if (type === 'call') preview = callHistorySnippet(row?.content, row?.sender_id)
  const readable = normalizeMessageText(row)
  if (preview) {
    // Call metadata is handled above and must not become raw JSON text.
  } else if (readable) preview = readable
  else if (row?.encrypted) preview = type === 'text' ? 'New message' : (row?.file_name ? `Attachment: ${row.file_name}` : 'New message')
  else if (type === 'text') preview = row?.content || 'New message'
  else if (type === 'call') preview = callHistorySnippet(row?.content)
  else if (type === 'voice') preview = 'Voice message'
  else if (type === 'image') preview = row?.file_name ? `Photo: ${row.file_name}` : 'Photo'
  else if (row?.file_name) preview = `Attachment: ${row.file_name}`
  else preview = 'New attachment received'
  return { title: senderName || 'New message', preview, type: 'message' }
}

export function isSystemNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window
}

export async function getNotificationPermission() {
  if (isNativeNotificationsAvailable()) {
    const { status } = await getNativeNotificationPermission()
    return status
  }
  if (!isSystemNotificationSupported()) return 'unsupported'
  return Notification.permission
}

async function getServiceWorkerRegistration() {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return null
  try {
    return (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.ready)
  } catch {
    return null
  }
}

// Delivers the notification through the native tray on Android/iOS, and through
// the service worker (falling back to the constructor) on the web. A failed
// native delivery falls through so the user still sees something.
async function createSystemNotification(detail) {
  if (isNativeNotificationsAvailable()) {
    const result = await showNativeNotification({
      id: detail.id,
      tag: detail.tag,
      chatId: detail.chatId,
      title: detail.title,
      body: detail.preview,
      url: detail.url,
      silent: detail.silent,
    })
    if (result.delivered) return
  }

  const NotificationApi = typeof window !== 'undefined' ? window.Notification : null
  if (!NotificationApi || NotificationApi.permission !== 'granted') return

  const options = {
    body: detail.preview,
    icon: detail.avatarUrl || '/logo-192.png',
    badge: '/logo-192.png',
    tag: detail.tag || undefined,
    renotify: false,
    timestamp: Date.now(),
    lang: 'en',
    dir: 'auto',
    data: {
      url: detail.url || '/app',
      notificationId: detail.id,
      chatId: detail.chatId,
      type: detail.type,
    },
  }
  if (detail.silent) options.silent = true

  const registration = await getServiceWorkerRegistration()
  if (registration && typeof registration.showNotification === 'function') {
    try {
      await registration.showNotification(detail.title, { ...options, actions: NOTIFICATION_ACTIONS })
      return
    } catch (error) {
      console.warn('Service worker could not display a notification; browser notification delivery will be used instead.', error)
    }
  }

  new NotificationApi(detail.title, options)
}

function isPageInactive() {
  if (typeof document === 'undefined') return false
  return document.visibilityState === 'hidden' || document.hasFocus?.() === false
}

function isConversationActive(chatId) {
  if (!chatId || typeof window === 'undefined' || isPageInactive()) return false
  const match = window.location?.pathname?.match(/^\/app\/chat\/([^/]+)\/?$/)
  if (!match) return false
  try {
    return decodeURIComponent(match[1]) === String(chatId)
  } catch {
    return match[1] === String(chatId)
  }
}

function displaySystemNotification(detail) {
  void createSystemNotification(detail).catch((error) => {
    console.warn('Could not display a system notification.', error)
  })
}

function playNotificationSound() {
  if (typeof window === 'undefined') return
  const { sound, tone, volume } = resolveNotificationPreferences()
  if (!sound) return
  playNotificationTone(tone, volume)
}

export async function requestNotificationPermission() {
  // On Android/iOS the plugin owns the runtime permission prompt.
  if (isNativeNotificationsAvailable()) {
    const { granted, status } = await ensureNativeNotificationPermission()
    return granted ? 'granted' : status
  }
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  if (Notification.permission === 'default') {
    try {
      await Notification.requestPermission()
    } catch {
      return Notification.permission
    }
  }
  return Notification.permission
}

function dispatch(detail) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('nexus:incoming-notification', { detail }))
}

// Shared detail shape for every incoming-message surface (in-app stack, browser
// notification, native tray) so ids, deep links and tags stay consistent.
function incomingDetail({ id, title, preview, avatarUrl, type = 'message', url, tag, chatId }) {
  const chatKey = chatId ? String(chatId) : undefined
  return {
    id: id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    preview,
    avatarUrl: avatarUrl || '/logo-192.png',
    type,
    url: url || (chatKey ? `/app/chat/${chatKey}` : '/app'),
    tag: tag || chatKey,
    chatId: chatKey,
  }
}

// In-app popup + sound + system notification for an incoming chat message.
// Routing every incoming message through here keeps the three surfaces in sync.
export function showIncomingNotification(params) {
  const detail = incomingDetail(params)
  if (isConversationActive(detail.chatId)) return null

  dispatch(detail)
  // Keep the operating system alert for when the user has left the page; an
  // in-app popup already covers an active session and avoids duplicate alerts.
  if (isPageInactive()) displaySystemNotification(detail)
  playNotificationSound()
  return detail
}

// Replaces an already-shown notification in place (same id/tag) with no sound, so
// a message that first appeared as an encrypted placeholder can quietly upgrade to
// its real text once this device decrypts it. The in-app stack only swaps entries
// still on screen; the tray notification is re-shown under its tag so the platform
// replaces it rather than stacking a duplicate.
export function updateNotificationPreview(params) {
  const detail = incomingDetail(params)

  dispatch({ ...detail, update: true })
  if (isPageInactive()) displaySystemNotification({ ...detail, silent: true })
  return detail
}

// Message-specific entry point: shows the built copy immediately, and for an
// encrypted body silently upgrades the notification to the decrypted text once it
// becomes readable. `decrypt` is injectable so the upgrade path stays testable.
export function showIncomingMessageNotification(row, { chatId, senderName, decrypt } = {}) {
  const chatKey = chatId != null ? String(chatId) : (row?.chat_id != null ? String(row.chat_id) : undefined)
  const messageId = row?.id != null ? `msg-${row.id}` : undefined
  const detail = showIncomingNotification({
    ...buildMessageNotification(row, senderName),
    id: messageId,
    tag: chatKey,
    chatId: chatKey,
  })

  if (!detail) return null

  if (row?.encrypted && chatKey) {
    void resolveEncryptedPreview(row, detail, decrypt || decryptForPreview)
  }
  return detail
}

// Default decryption is resolved lazily so importing this module never pulls the
// crypto/supabase graph into every bundle (or the Node test runner).
async function decryptForPreview(chatId, content) {
  const { decryptMessage } = await import('./crypto/e2ee.js')
  return decryptMessage(chatId, content, true)
}

async function resolveEncryptedPreview(row, detail, decrypt) {
  try {
    const text = await decrypt(detail.chatId, row?.content)
    if (!text) return
    updateNotificationPreview({ ...detail, preview: text, silent: true })
  } catch {
    // Legacy ciphertext may be unreadable locally; keep the neutral fallback
    // already supplied by buildMessageNotification rather than a lock label.
  }
}

export function showSystemNotification({ title, preview, avatarUrl, type = 'system' }) {
  const detail = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    preview,
    avatarUrl: avatarUrl || '/logo-192.png',
    type,
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nexus:system-notification', { detail }))
  }
  displaySystemNotification(detail)
  playNotificationSound()
  return detail
}
