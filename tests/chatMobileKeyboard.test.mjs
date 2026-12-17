import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  chatScrollKey,
  isPinnedToBottom,
  readChatScrollPosition,
  SCROLL_PIN_THRESHOLD,
  writeChatScrollPosition,
} from '../src/lib/chatScroll.js'

// Contract guards for the mobile-keyboard chat scrolling fix: opening the
// on-screen keyboard must keep the composer above it, never scroll the page or
// the app shell, and never move a reader who has scrolled up.

const sourceOf = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), 'utf8')

test('the bottom-pin decision tolerates sub-pixel and momentum slack but not a real scroll-up', () => {
  assert.equal(SCROLL_PIN_THRESHOLD, 48)
  // Exactly at the end, and a moment later still effectively at the end.
  assert.equal(isPinnedToBottom({ scrollHeight: 1000, scrollTop: 400, clientHeight: 600 }), true)
  assert.equal(isPinnedToBottom({ scrollHeight: 1000, scrollTop: 400.4, clientHeight: 600 }), true)
  // Within the threshold still counts as the bottom.
  assert.equal(isPinnedToBottom({ scrollHeight: 1000, scrollTop: 1000 - 600 - 48, clientHeight: 600 }), true)
  // One pixel past the threshold is a genuine scroll-up.
  assert.equal(isPinnedToBottom({ scrollHeight: 1000, scrollTop: 1000 - 600 - 49, clientHeight: 600 }), false)
  assert.equal(isPinnedToBottom({ scrollHeight: 1000, scrollTop: 0, clientHeight: 600 }), false)
  // An unmeasured or empty container reads as pinned, like an empty thread.
  assert.equal(isPinnedToBottom(), true)
})

test('chat scroll position is isolated and persisted for remount restoration', () => {
  const values = new Map()
  const storage = {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
  }
  assert.equal(chatScrollKey('chat-1', 'user-1'), 'nexus-chat-scroll:user-1:chat-1')
  assert.equal(writeChatScrollPosition('chat-1', 'user-1', 420.5, storage), true)
  assert.equal(readChatScrollPosition('chat-1', 'user-1', storage), 420.5)
  assert.equal(readChatScrollPosition('chat-2', 'user-1', storage), null)
  assert.equal(readChatScrollPosition('chat-1', 'user-2', storage), null)
})

test('the chat scrolls its own message list instead of calling scrollIntoView', () => {
  const view = sourceOf('../src/components/chat/ChatView.jsx')
  // scrollIntoView scrolls every scrollable ancestor, which drags the whole page
  // (and the composer) around when the keyboard animates — the original defect.
  assert.doesNotMatch(view, /\.scrollIntoView\(/)
  // Auto-scroll targets the message list element directly.
  assert.match(view, /const scrollRef = useRef\(null\)/)
  assert.match(view, /el\.scrollTo\(\{ top: el\.scrollHeight, behavior: mode \}\)/)
  // The list element is the one wired to the ref, and it is inside the shell.
  assert.match(view, /<div ref=\{scrollRef\} onScroll=\{handleListScroll\}/)
  assert.match(view, /overflow-y-auto overflow-x-hidden overscroll-contain/)
})

test('auto-scroll respects the reader and never fights the keyboard animation', () => {
  const view = sourceOf('../src/components/chat/ChatView.jsx')
  const normalized = view.replace(/\s+/g, ' ')
  // New messages only re-pin when the reader is already at the bottom.
  assert.match(normalized, /if \(pinnedRef\.current\) scrollToBottom\('smooth'\)/)
  // The keyboard's burst of visualViewport resizes coalesces into one frame and
  // re-pins instantly (no smooth scroll racing the animation).
  assert.match(normalized, /frame = 0;? if \(pinnedRef\.current\) scrollToBottom\('auto'\) \}\)/)
  assert.match(normalized, /if \(frame\) window\.cancelAnimationFrame\(frame\)/)
  // Scroll position tracking uses the shared pure decision.
  assert.match(normalized, /pinnedRef\.current = isPinnedToBottom\(el\)/)
  // Opening a thread starts pinned to its newest message.
  assert.match(normalized, /pinnedRef\.current = true/)
})

test('the viewport-inset hook still publishes the mobile shell variables', () => {
  const hook = sourceOf('../src/hooks/useViewportInsets.js')
  for (const variable of ['--vv-height', '--keyboard-inset', '--bottom-nav-height', '--chat-bottom-offset']) {
    assert.ok(hook.includes(`setProperty('${variable}'`), `${variable} must be published`)
  }
  assert.match(hook, /classList\.toggle\('keyboard-open', keyboardOpen\)/)
  // The visual viewport drives the measurement on mobile.
  assert.match(hook, /window\.visualViewport/)
})

test('the composer caps its growth by the visible viewport, not the layout viewport', () => {
  const input = sourceOf('../src/components/chat/MessageInput.jsx')
  assert.match(input, /window\.visualViewport\?\.height \|\| window\.innerHeight/)
  assert.match(input, /const cap = Math\.min\(available \* 0\.4, 180\)/)
})

test('the composer is sticky and re-pins after its size changes', () => {
  const view = sourceOf('../src/components/chat/ChatView.jsx')
  const css = sourceOf('../src/index.css')
  assert.match(view, /data-chat-composer/)
  assert.match(view, /typeof ResizeObserver/)
  assert.match(view, /pinnedRef\.current\) scrollToBottom\('auto'\)/)
  assert.match(view, /readChatScrollPosition\(chat\.id, user\?\.id\)/)
  assert.match(view, /writeChatScrollPosition\(chat\.id, user\?\.id, el\.scrollTop\)/)
  assert.match(css, /position:\s*sticky/)
  assert.match(css, /bottom:\s*0/)
  assert.match(css, /padding-bottom:\s*max\(var\(--chat-gap\), env\(safe-area-inset-bottom\)\)/)
})
