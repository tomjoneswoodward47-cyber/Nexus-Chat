import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  NOTIFICATION_ACTIONS,
  buildMessageNotification,
  resolveNotificationPreferences,
  showIncomingMessageNotification,
  showIncomingNotification,
  updateNotificationPreview,
} from '../src/lib/notifications.js'
import { encodeCallHistory } from '../src/lib/callHistory.js'

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const persistence = read('../src/lib/persistence.js')
const sw = read('../public/sw.js')
const stack = read('../src/components/chat/NotificationStack.jsx')
const layout = read('../src/layouts/ChatLayout.jsx')

// Saves and restores a global so each test can stub browser APIs safely.
function setGlobal(name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  return () => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
}

// Builds a minimal browser-like environment: a window with a localStorage that
// backs the flat settings keys, plus a recorded event log.
function stubBrowser({ storage = {}, showNotification, permission = 'granted', visibilityState = 'hidden', pathname = '/app' } = {}) {
  const store = new Map(Object.entries(storage).map(([key, value]) => [key, JSON.stringify(value)]))
  const events = []
  const shown = []
  let permissionRequests = 0

  const NotificationStub = Object.assign(
    function Notification(title, options) { shown.push({ title, options, via: 'constructor' }) },
    {
      permission,
      requestPermission: async () => {
        permissionRequests += 1
        return permission
      },
    },
  )

  const restores = [
    setGlobal('window', {
      dispatchEvent: (event) => { events.push(event); return true },
      localStorage: { getItem: (key) => (store.has(key) ? store.get(key) : null) },
      Notification: NotificationStub,
      location: { pathname },
    }),
    setGlobal('CustomEvent', class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init?.detail }
    }),
    setGlobal('Notification', NotificationStub),
    setGlobal('document', {
      visibilityState,
      hasFocus: () => visibilityState === 'visible',
    }),
  ]

  if (showNotification) {
    restores.push(setGlobal('navigator', {
      serviceWorker: {
        getRegistration: async () => ({ showNotification: async (title, options) => shown.push({ title, options, via: 'worker' }) }),
        ready: Promise.resolve(null),
      },
    }))
  } else {
    restores.push(setGlobal('navigator', { serviceWorker: null }))
  }

  return {
    events,
    shown,
    get permissionRequests() { return permissionRequests },
    restore: () => restores.reverse().forEach((restore) => restore()),
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

test('preview copy matches the message type across every notification surface', () => {
  assert.deepEqual(buildMessageNotification({ type: 'text', content: 'Hello there' }), {
    title: 'New message', preview: 'Hello there', type: 'message',
  })
  assert.equal(buildMessageNotification({ type: 'text', encrypted: true, content: 'ciphertext' }).preview, 'Encrypted message')
  // An encrypted payload never leaks its content, even for attachments.
  assert.equal(buildMessageNotification({ type: 'image', encrypted: true, file_name: 'a.png' }).preview, 'Encrypted message')
  assert.equal(buildMessageNotification({ type: 'voice' }).preview, 'Voice message')
  assert.equal(buildMessageNotification({ type: 'image', file_name: 'holiday.png' }).preview, 'Photo: holiday.png')
  assert.equal(buildMessageNotification({ type: 'file', file_name: 'notes.pdf' }).preview, 'Attachment: notes.pdf')
  assert.equal(buildMessageNotification({ type: 'file' }).preview, 'New attachment received')
  assert.equal(buildMessageNotification({ type: 'text' }).preview, 'New message')
  assert.equal(buildMessageNotification({ type: 'text' }, 'Ada Lovelace').title, 'Ada Lovelace')
})

test('a call row names the call outcome in the notification preview', () => {
  const missedVideo = encodeCallHistory({ callId: 'c1', kind: 'video', outcome: 'missed', duration: 0, callerId: 'peer', endedAt: '2026-10-20T12:00:00.000Z' })
  // A notification is always shown to the recipient, so the incoming wording is used.
  assert.equal(buildMessageNotification({ type: 'call', content: missedVideo }).preview, 'Missed video call')

  const missedVoice = encodeCallHistory({ callId: 'c2', kind: 'voice', outcome: 'missed', duration: 0, callerId: 'peer', endedAt: '2026-10-20T12:00:00.000Z' })
  assert.equal(buildMessageNotification({ type: 'call', content: missedVoice }).preview, 'Missed voice call')

  const completed = encodeCallHistory({ callId: 'c3', kind: 'voice', outcome: 'completed', duration: 60, callerId: 'peer', endedAt: '2026-10-20T12:00:00.000Z' })
  assert.equal(buildMessageNotification({ type: 'call', content: completed }).preview, 'Incoming voice call · 1:00')

  // A malformed call body still yields a readable label rather than raw JSON.
  assert.equal(buildMessageNotification({ type: 'call', content: 'not-json' }).preview, 'Call')
})

test('mute, tone and volume preferences are read from storage with sane defaults', () => {
  // Without a browser environment the defaults are used.
  assert.deepEqual(resolveNotificationPreferences(), { sound: true, tone: 'chime', volume: 0.5 })

  const browser = stubBrowser({ storage: { notificationSound: false, notificationTone: 'pop', notificationVolume: 0.2 } })
  try {
    assert.deepEqual(resolveNotificationPreferences(), { sound: false, tone: 'pop', volume: 0.2 })
  } finally {
    browser.restore()
  }
})

test('a muted user hears nothing but still sees the popup and system notification', async () => {
  const browser = stubBrowser({ storage: { notificationSound: false } })
  try {
    const detail = showIncomingNotification({ title: 'New message', preview: 'Hi', tag: 'chat-1' })
    assert.equal(browser.events.length, 1)
    assert.equal(browser.events[0].type, 'nexus:incoming-notification')
    assert.equal(browser.events[0].detail.preview, 'Hi')
    assert.equal(detail.tag, 'chat-1')
    await flush()
    // Delivery still happens; only the tone is suppressed.
    assert.equal(browser.shown.length, 1)
  } finally {
    browser.restore()
  }
})

test('incoming notifications dispatch the in-app popup event and carry defaults', () => {
  const browser = stubBrowser()
  try {
    const detail = showIncomingNotification({ preview: 'Pick up where you left off' })
    assert.equal(browser.events.length, 1)
    assert.equal(detail.type, 'message')
    assert.equal(detail.avatarUrl, '/logo-192.png')
    assert.match(detail.id, /^\d+-[a-z0-9]+$/)
  } finally {
    browser.restore()
  }
})

test('system notifications go through the service worker with action buttons', async () => {
  const browser = stubBrowser({ showNotification: true })
  try {
    showIncomingNotification({ title: 'New message', preview: 'See you soon', tag: 'chat-9' })
    await flush()
    assert.equal(browser.shown.length, 1)
    const [{ title, options, via }] = browser.shown
    assert.equal(via, 'worker')
    assert.equal(title, 'New message')
    assert.equal(options.body, 'See you soon')
    assert.equal(options.tag, 'chat-9')
    assert.equal(options.renotify, false)
    assert.equal(options.badge, '/logo-192.png')
    assert.equal(options.lang, 'en')
    assert.equal(options.dir, 'auto')
    assert.deepEqual(options.actions, NOTIFICATION_ACTIONS)
    assert.equal(options.data.url, '/app')
    assert.equal(options.data.chatId, undefined)
  } finally {
    browser.restore()
  }
})

test('active sessions get the in-app alert without a duplicate operating-system notification', async () => {
  const browser = stubBrowser({ visibilityState: 'visible' })
  try {
    showIncomingNotification({ title: 'New message', preview: 'Already on screen' })
    await flush()
    assert.equal(browser.events.length, 1)
    assert.equal(browser.shown.length, 0)
    assert.equal(browser.permissionRequests, 0)
  } finally {
    browser.restore()
  }
})

test('messages in the foreground conversation do not show notification surfaces', async () => {
  const browser = stubBrowser({ visibilityState: 'visible', pathname: '/app/chat/chat-42' })
  try {
    const detail = showIncomingMessageNotification(
      { id: 'm-active', type: 'text', content: 'Already in this conversation', chat_id: 'chat-42' },
      { chatId: 'chat-42' },
    )
    await flush()

    assert.equal(detail, null)
    assert.equal(browser.events.length, 0)
    assert.equal(browser.shown.length, 0)
  } finally {
    browser.restore()
  }
})

test('messages from other conversations still notify while a chat is open', () => {
  const browser = stubBrowser({ visibilityState: 'visible', pathname: '/app/chat/chat-42' })
  try {
    showIncomingNotification({ title: 'Ada', preview: 'A different chat', chatId: 'chat-99' })
    assert.equal(browser.events.length, 1)
    assert.equal(browser.events[0].detail.chatId, 'chat-99')
  } finally {
    browser.restore()
  }
})

test('an active conversation still gets a system notification when the page is hidden', async () => {
  const browser = stubBrowser({ pathname: '/app/chat/chat-42' })
  try {
    showIncomingNotification({ title: 'Ada', preview: 'A hidden-tab message', chatId: 'chat-42' })
    await flush()
    assert.equal(browser.events.length, 1)
    assert.equal(browser.shown.length, 1)
  } finally {
    browser.restore()
  }
})

test('a background message never prompts again when notification permission is denied', async () => {
  const browser = stubBrowser({ permission: 'denied' })
  try {
    showIncomingNotification({ title: 'New message', preview: 'No permission' })
    await flush()
    assert.equal(browser.events.length, 1)
    assert.equal(browser.shown.length, 0)
    assert.equal(browser.permissionRequests, 0)
  } finally {
    browser.restore()
  }
})

test('system notifications fall back to the Notification constructor without a worker', async () => {
  const browser = stubBrowser()
  try {
    showIncomingNotification({ title: 'New message', preview: 'Fallback path' })
    await flush()
    assert.equal(browser.shown.length, 1)
    assert.equal(browser.shown[0].via, 'constructor')
    assert.equal(browser.shown[0].options.body, 'Fallback path')
  } finally {
    browser.restore()
  }
})

test('an encrypted message notification upgrades to its decrypted text in place', async () => {
  const browser = stubBrowser()
  try {
    const detail = showIncomingMessageNotification(
      { id: 'm-1', type: 'text', encrypted: true, content: 'ciphertext', chat_id: 'chat-42' },
      {
        chatId: 'chat-42',
        decrypt: async (chatId, content) => {
          assert.equal(chatId, 'chat-42')
          assert.equal(content, 'ciphertext')
          return 'See you at 5'
        },
      },
    )

    // First paint: the silent lock label, keyed to the message so it can be replaced.
    assert.equal(browser.events.length, 1)
    assert.equal(browser.events[0].detail.preview, 'Encrypted message')
    assert.equal(browser.events[0].detail.id, 'msg-m-1')
    assert.notEqual(browser.events[0].detail.update, true)
    assert.equal(detail.id, 'msg-m-1')

    await flush()

    // Second paint: the real text, flagged as an in-place update on the same id/tag.
    assert.equal(browser.events.length, 2)
    const upgrade = browser.events[1].detail
    assert.equal(upgrade.update, true)
    assert.equal(upgrade.id, 'msg-m-1')
    assert.equal(upgrade.tag, 'chat-42')
    assert.equal(upgrade.preview, 'See you at 5')
  } finally {
    browser.restore()
  }
})

test('an unreadable encrypted message keeps only the silent placeholder', async () => {
  const browser = stubBrowser()
  try {
    showIncomingMessageNotification(
      { id: 'm-2', type: 'text', encrypted: true, content: 'x', chat_id: 'c' },
      { chatId: 'c', decrypt: async () => { throw new Error('no peer key') } },
    )
    await flush()
    assert.equal(browser.events.length, 1)
    assert.equal(browser.events[0].detail.preview, 'Encrypted message')
    assert.notEqual(browser.events[0].detail.update, true)
  } finally {
    browser.restore()
  }
})

test('suppressed encrypted messages do not decrypt or emit a late preview update', async () => {
  const browser = stubBrowser({ visibilityState: 'visible', pathname: '/app/chat/chat-active' })
  try {
    let decryptCalled = false
    const detail = showIncomingMessageNotification(
      { id: 'm-suppressed', type: 'text', encrypted: true, content: 'ciphertext', chat_id: 'chat-active' },
      {
        chatId: 'chat-active',
        decrypt: async () => { decryptCalled = true; return 'Private text' },
      },
    )
    await flush()

    assert.equal(detail, null)
    assert.equal(decryptCalled, false)
    assert.equal(browser.events.length, 0)
  } finally {
    browser.restore()
  }
})

test('a plaintext message never triggers a decrypt-driven update', async () => {
  const browser = stubBrowser()
  try {
    let called = false
    showIncomingMessageNotification(
      { id: 'm-3', type: 'text', content: 'Hi there', chat_id: 'c' },
      { chatId: 'c', decrypt: async () => { called = true; return 'nope' } },
    )
    await flush()
    assert.equal(called, false)
    assert.equal(browser.events.length, 1)
    assert.equal(browser.events[0].detail.preview, 'Hi there')
  } finally {
    browser.restore()
  }
})

test('preview updates reuse the same id and tag without a fresh dismiss cycle', () => {
  const browser = stubBrowser()
  try {
    updateNotificationPreview({ id: 'msg-9', title: 'Ada', preview: 'Real text', chatId: 'chat-9' })
    assert.equal(browser.events.length, 1)
    assert.equal(browser.events[0].detail.update, true)
    assert.equal(browser.events[0].detail.id, 'msg-9')
    assert.equal(browser.events[0].detail.tag, 'chat-9')
    assert.equal(browser.events[0].detail.preview, 'Real text')
  } finally {
    browser.restore()
  }
})

test('message polling and realtime both route through the shared notification helper', () => {
  assert.match(persistence, /import \{ buildMessageNotification, showIncomingMessageNotification \} from '\.\/notifications\.js'/)
  // Every incoming message notification goes through the shared helper so the
  // popup, the system notification and the sound stay in sync.
  assert.match(persistence, /for \(const notification of notifications\) showIncomingMessageNotification\(notification\.source, \{ chatId: notification\.chatId \}\)/)
  assert.match(persistence, /showIncomingMessageNotification\(row, \{ chatId: String\(row\.chat_id\) \}\)/)
  // The raw event must never be emitted directly, or the OS notification and
  // sound would be skipped.
  assert.doesNotMatch(persistence, /emit\('nexus:incoming-notification'/)
})

test('the service worker handles notification clicks and push delivery', () => {
  assert.match(sw, /addEventListener\('notificationclick'/)
  assert.match(sw, /event\.action === 'dismiss'/)
  assert.match(sw, /self\.clients\.openWindow/)
  assert.match(sw, /function notificationUrl\(value\)/)
  assert.match(sw, /url\.origin === self\.location\.origin/)
  assert.match(sw, /addEventListener\('push'/)
  assert.match(sw, /self\.registration\.showNotification/)
  assert.match(sw, /client\.visibilityState === 'visible' && client\.focused/)
  assert.match(sw, /renotify: false/)
  assert.match(sw, /badge: '\/logo-192\.png'/)
  assert.match(sw, /action: 'open'/)
})

test('browser permission is requested only from the explicit settings control', () => {
  const settings = read('../src/components/chat/settings/NotificationsSettings.jsx')
  assert.doesNotMatch(layout, /requestNotificationPermission|Notification permissions needed/)
  assert.match(settings, /onClick=\{enableMessageNotifications\}/)
  assert.match(settings, /await requestNotificationPermission\(\)/)
})

test('the in-app stack renders in every layout with a manual dismiss control', () => {
  assert.match(layout, /<NotificationStack \/>/)
  assert.match(stack, /'nexus:incoming-notification'/)
  assert.match(stack, /'nexus:system-notification'/)
  assert.match(stack, /aria-label="Dismiss notification"/)
  assert.match(stack, /pointer-events-auto/)
  assert.match(stack, /role="status"/)
  // Decrypted previews swap the existing entry in place rather than stacking a duplicate.
  assert.match(stack, /detail\.update/)
  assert.match(stack, /prev\.map\(\(item\) => \(item\.id === id \? next : item\)\)/)
})
