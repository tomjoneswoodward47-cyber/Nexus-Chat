/* eslint-disable react/prop-types */
import { Fragment, useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { ArrowLeftIcon, PhoneIcon } from '@heroicons/react/24/solid'
import Avatar from './Avatar'
import MessageInput from './MessageInput'
import MessageBubble from './MessageBubble'
import { useSetting } from '../../hooks/useSetting'
import { getWallpaperById } from '../../lib/wallpapers'
import { decryptMessage } from '../../lib/crypto/e2ee'
import { useCall } from '../../lib/callContextState'
import { sendChatMessage, toggleMessageReaction, sendReadReceipt, clearChatUnread } from '../../lib/persistence'
import { isChatServiceAvailable, newId, archiveChat } from '../../lib/persistence'
import { useAuth } from '../../lib/authContextState'
import { Search, X, MessageCircle, Video, Phone, MessageSquare, UserRound, UserX, UserCheck, Flag, Archive } from 'lucide-react'
import ChatButton from './ChatButton'
import VerificationBadge from './VerificationBadge'
import ContactInfoDialog from './ContactInfoDialog'
import ReportDialog from '../ReportDialog'
import { peerIdOf, chatDisplayName, isPreviewableMessage, cacheChatPreviewText } from '../../lib/chatPreview'
import { resolveMessages, decodeContent, encodeReply, normalizeMessageText } from '../../lib/chatProtocol'
import { formatMessageDay, messageDayKey } from '../../lib/relativeTime'
import { blockUser, unblockUser, getBlockedUserIds, isModerationAvailable } from '../../lib/moderation'
import { isPinnedToBottom, readChatScrollPosition, writeChatScrollPosition } from '../../lib/chatScroll'
import { supabase, isSupabaseConfigured } from '../../lib/supabase'
import { isAppwriteAuthEnabled } from '../../lib/appwrite'
import { startPresenceSync } from '../../lib/presenceStatus'
import { useLastSeenStatus } from '../../hooks/useLastSeenStatus'
import { useTypingBroadcast } from '../../hooks/useTypingBroadcast'
import { chatSounds } from '../../lib/chatSounds'
import TypingIndicator from './TypingIndicator'

// Bounded self-heal for a failed decrypt: a message usually fails because the
// contact's key was not reachable yet (or was rotated mid-session), so retry a
// few times with a delay before leaving the shared placeholder up.
const MAX_DECRYPT_RETRIES = 3
const DECRYPT_RETRY_DELAY_MS = 2500

// One row inside the recipient action menu. Non-primary so it stays focusable
// only through the menu's roving-focus keyboard handling.
function MenuItem({ icon: Icon, children, onClick, disabled = false, tone = 'default' }) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-40 ${
        tone === 'danger' ? 'text-destructive hover:bg-destructive/10' : 'text-foreground hover:bg-muted'
      }`}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{children}</span>
    </button>
  )
}

// eslint-disable-next-line react/prop-types
export default function ChatView({ chat, onBack, autoStartCall = false }) {
  const [messages, setMessages] = useState(chat?.messages || [])
  const [decryptedMessages, setDecryptedMessages] = useState({})
  const [sendError, setSendError] = useState('')
  const [reply, setReply] = useState(null)
  const [showSearch, setShowSearch] = useState(false)
  const [search, setSearch] = useState('')
  const [reacting, setReacting] = useState(false)
  // The inner message scroller. Auto-scroll talks to this element directly
  // (never to scrollIntoView) so bringing the newest message into view can never
  // scroll an ancestor — scrolling every scrollable ancestor is what used to
  // move the whole chat page (and the composer) when the mobile keyboard opened.
  const scrollRef = useRef(null)
  const composerRef = useRef(null)
  const restoredScrollChatRef = useRef('')
  // Whether the reader is parked at the bottom of the thread. New messages and
  // keyboard resizes only re-pin to the bottom while this is true, so a reader
  // who scrolled up keeps their place.
  const pinnedRef = useRef(true)
  // Message ids already attempted in this chat; keeps the decrypt effect from
  // retrying a failure on every render while still allowing a retry after the
  // next realtime refetch brings a fresh message list.
  const decryptAttemptsRef = useRef(new Set())
  // Per-message failure counts for the bounded self-heal retry below.
  const decryptFailuresRef = useRef(new Map())
  // Handle to the single pending retry timer so it can be replaced or cleared.
  const decryptRetryTimerRef = useRef(null)
  // Bumped to force the decrypt effect to re-run once a retry is due.
  const [decryptRetryTick, setDecryptRetryTick] = useState(0)
  const [chatWallpaper] = useSetting('chatWallpaper', 'nature')
  const wallpaper = getWallpaperById(chatWallpaper)
  const [readReceiptsEnabled] = useSetting('readReceipts', true)
  const [notificationSound] = useSetting('notificationSound', true)
  const [notificationVolume] = useSetting('notificationVolume', 0.5)
  // Highest receipt status already sent for each received message id, so a
  // refetch never re-acknowledges the same message (which would loop).
  const receiptStateRef = useRef(new Map())
  const [threadVisible, setThreadVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden')
  const [peerPresenceData, setPeerPresenceData] = useState(() => ({ online: false, lastSeen: null }))
  const peerPresence = useLastSeenStatus(peerPresenceData)

  const { call, initiateCall, videoSupported } = useCall()
  const { user } = useAuth()
  const didAutoStartCall = useRef(false)
  const peerId = peerIdOf(chat, user?.id)
  const peerName = chatDisplayName(chat, user?.id)
  const { typingUsers, notifyTyping, stopTyping } = useTypingBroadcast({
    conversationId: chat?.id,
    currentUserId: user?.id,
    displayName: user?.fullName || user?.firstName || user?.email || 'User',
  })

  useEffect(() => {
    chatSounds.setMuted(notificationSound === false)
    chatSounds.setVolume(Number(notificationVolume) || 0)
  }, [notificationSound, notificationVolume])

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured() || isAppwriteAuthEnabled() || !supabase) return undefined
    startPresenceSync(supabase)
    return undefined
  }, [user?.id])

  useEffect(() => {
    if (!peerId || isAppwriteAuthEnabled() || !supabase) {
      setPeerPresenceData({ online: false, lastSeen: null })
      return undefined
    }

    let active = true
    const refreshPresence = async () => {
      try {
        const { data, error } = await supabase.rpc('list_member_profiles', { p_ids: [peerId] })
        if (error) throw error
        const profile = Array.isArray(data) ? data.find((row) => String(row.id) === String(peerId)) : null
        if (active) setPeerPresenceData({
          online: Boolean(profile?.online),
          lastSeen: profile?.last_seen,
        })
      } catch (error) {
        console.warn('Could not load recipient presence:', error?.message || error)
        if (active) setPeerPresenceData({ online: false, lastSeen: null })
      }
    }

    refreshPresence()
    const interval = window.setInterval(refreshPresence, 30000)
    const channel = supabase
      .channel(`nexus-member-presence:${peerId}`)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'members',
        filter: `id=eq.${peerId}`,
      }, (payload) => {
        if (!active) return
        setPeerPresenceData({
          online: Boolean(payload.new?.online),
          lastSeen: payload.new?.last_seen,
        })
      })
      .subscribe()
    return () => {
      active = false
      window.clearInterval(interval)
      try { supabase.removeChannel(channel) } catch { /* Best-effort realtime cleanup. */ }
    }
  }, [peerId])

  // Recipient action menu (avatar / name / username in the header).
  const [recipientMenuOpen, setRecipientMenuOpen] = useState(false)
  const [recipientBlocked, setRecipientBlocked] = useState(false)
  const [menuError, setMenuError] = useState('')
  const [reportOpen, setReportOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [focusSignal, setFocusSignal] = useState(0)
  const menuRef = useRef(null)
  const menuTriggerRef = useRef(null)

  const startCall = useCallback((video = false) => {
    if (!peerId) return
    initiateCall({
      chatId: chat.id,
      peerId,
      peerName: chatDisplayName(chat, user?.id),
      peerAvatar: chat.avatar_url,
      video: video === true,
    })
  }, [chat, peerId, user?.id, initiateCall])

  // The number-lookup "Call" action arrives with autoStartCall; fire the call once.
  useEffect(() => {
    if (!autoStartCall || didAutoStartCall.current) return
    didAutoStartCall.current = true
    startCall()
  }, [autoStartCall, startCall])

  // A fresh conversation starts with the menu and any transient menu errors gone.
  useEffect(() => {
    setRecipientMenuOpen(false)
    setMenuError('')
    setReportOpen(false)
    setProfileOpen(false)
  }, [chat?.id])

  // Whether the viewer has already blocked this recipient, so the menu offers the
  // right action. Best-effort: an unavailable lookup leaves it unblocked.
  useEffect(() => {
    let active = true
    if (!peerId) { setRecipientBlocked(false); return undefined }
    getBlockedUserIds().then((ids) => {
      if (active) setRecipientBlocked(ids.map(String).includes(String(peerId)))
    }).catch(() => {})
    return () => { active = false }
  }, [peerId])

  // Dismiss the menu on an outside pointer (mouse or touch) press, or Escape.
  useEffect(() => {
    if (!recipientMenuOpen) return undefined
    const onPointerDown = (event) => {
      const target = event.target
      if (menuRef.current?.contains(target) || menuTriggerRef.current?.contains(target)) return
      setRecipientMenuOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return
      setRecipientMenuOpen(false)
      menuTriggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [recipientMenuOpen])

  // Move focus into the menu when it opens so keyboard users land on the first item.
  useEffect(() => {
    if (!recipientMenuOpen) return
    const first = menuRef.current?.querySelector('[role="menuitem"]:not([disabled])')
    first?.focus()
  }, [recipientMenuOpen])

  const onMenuKeyDown = useCallback((event) => {
    const items = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]:not([disabled])') || [])
    if (!items.length) return
    const index = items.indexOf(document.activeElement)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      items[(index + 1) % items.length].focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      items[(index - 1 + items.length) % items.length].focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      items[0].focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      items[items.length - 1].focus()
    }
  }, [])

  const requestMessage = useCallback(() => {
    setRecipientMenuOpen(false)
    setFocusSignal((token) => token + 1)
  }, [])

  const handleBlockToggle = useCallback(async () => {
    setRecipientMenuOpen(false)
    setMenuError('')
    if (!peerId) return
    if (!isModerationAvailable()) {
      setMenuError('Blocking is unavailable right now. Please try again later.')
      return
    }
    try {
      if (recipientBlocked) {
        await unblockUser(peerId)
        setRecipientBlocked(false)
      } else {
        await blockUser(peerId)
        setRecipientBlocked(true)
      }
    } catch (error) {
      setMenuError(error?.message || 'Could not update the block state.')
    }
  }, [peerId, recipientBlocked])

  // Parks this conversation in the viewer's own archive and returns to the list,
  // where it moves out of the active chats and into the archive view.
  const handleArchive = useCallback(async () => {
    setRecipientMenuOpen(false)
    setMenuError('')
    try {
      await archiveChat(chat.id, user?.id)
      onBack?.()
    } catch (error) {
      setMenuError(error?.message || 'Could not archive this conversation.')
    }
  }, [chat.id, user?.id, onBack])

  // Scrolls the message list itself to its newest message. Targeting the list's
  // own scrollTop — rather than scrollIntoView on the anchor — keeps every other
  // scroller (the window, the app shell) untouched, so the composer never gets
  // pushed off-screen when the mobile keyboard opens. The explicit behavior also
  // overrides the container's CSS `scroll-behavior: smooth`, so an instant
  // bottom-pin during the keyboard animation never animates.
  const scrollToBottom = useCallback((behavior = 'auto') => {
    const el = scrollRef.current
    if (!el) return
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const mode = behavior === 'smooth' && !reduceMotion ? 'smooth' : 'auto'
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: mode })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }, [])

  // Remembers whether the reader is parked at the bottom so auto-scroll can
  // respect where they are. The threshold absorbs sub-pixel and momentum
  // rounding so "at the bottom" is not lost to a pixel of slack.
  const handleListScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    pinnedRef.current = isPinnedToBottom(el)
    writeChatScrollPosition(chat.id, user?.id, el.scrollTop)
  }, [chat.id, user?.id])

  useEffect(() => {
    setMessages(chat?.messages || [])
  }, [chat?.id, chat?.messages])

  // Receipt bookkeeping belongs to one conversation only.
  useEffect(() => {
    receiptStateRef.current = new Map()
  }, [chat?.id])

  // Opening the conversation clears its unread badge, including missed-call
  // alerts raised while the thread was closed.
  useEffect(() => {
    if (chat?.id) clearChatUnread(chat.id)
  }, [chat?.id])

  useEffect(() => {
    const onVisibility = () => setThreadVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  // Acknowledge messages received from peers: a visible thread means "read",
  // otherwise "delivered". Each id is acknowledged at most once (and only ever
  // upgraded), so a refetch cannot loop, and nothing is sent when the user has
  // turned receipts off.
  useEffect(() => {
    if (!readReceiptsEnabled || !user?.id) return
    const pending = { delivered: [], read: [] }
    for (const message of messages) {
      if (message.type === 'receipt' || message.type === 'reaction') continue
      const sender = String(message.sender_id || '')
      if (!sender || sender === 'me' || sender === String(user.id)) continue
      const alreadySent = receiptStateRef.current.get(message.id)
      if (alreadySent === 'read') continue
      if (threadVisible) {
        receiptStateRef.current.set(message.id, 'read')
        pending.read.push(message.id)
      } else if (!alreadySent) {
        receiptStateRef.current.set(message.id, 'delivered')
        pending.delivered.push(message.id)
      }
    }
    if (!pending.read.length && !pending.delivered.length) return
    ;(async () => {
      try {
        if (pending.read.length) await sendReadReceipt(chat.id, user.id, pending.read, 'read')
        if (pending.delivered.length) await sendReadReceipt(chat.id, user.id, pending.delivered, 'delivered')
      } catch { /* Receipts are best-effort and must not disturb the thread. */ }
    })()
  }, [messages, chat.id, user?.id, readReceiptsEnabled, threadVisible])

  // Pin to the newest message when the thread opens or a new message arrives
  // while the reader is at the bottom; otherwise leave their scroll position
  // exactly where it is.
  useEffect(() => {
    if (pinnedRef.current) scrollToBottom('smooth')
  }, [messages, scrollToBottom])

  // The on-screen keyboard resizes the visual viewport, firing a burst of resize
  // events while it animates. Coalesce them into one animation frame and only
  // re-pin (instantly) when the reader was already at the bottom, so the list is
  // never scrolled out from under them and the smooth scroll never fights the
  // keyboard animation.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let frame = 0
    const onResize = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        if (pinnedRef.current) scrollToBottom('auto')
      })
    }
    viewport.addEventListener('resize', onResize)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', onResize)
    }
  }, [scrollToBottom])

  // Composer growth (multi-line text, reply row, stickers, upload/errors) changes
  // the message viewport but not the message list itself. Observe the actual
  // composer height and re-pin only when the reader was already at the bottom.
  useEffect(() => {
    const composer = composerRef.current
    if (!composer || typeof ResizeObserver === 'undefined') return undefined
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (frame) window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        frame = 0
        if (pinnedRef.current) scrollToBottom('auto')
      })
    })
    observer.observe(composer)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [scrollToBottom])

  // Cached plaintext and in-flight attempts belong to one conversation only.
  useEffect(() => {
    // A newly opened thread always starts pinned to its newest message.
    pinnedRef.current = true
    restoredScrollChatRef.current = ''
    setDecryptedMessages({})
    decryptFailuresRef.current = new Map()
    if (decryptRetryTimerRef.current) {
      clearTimeout(decryptRetryTimerRef.current)
      decryptRetryTimerRef.current = null
    }
    decryptAttemptsRef.current = new Set()
  }, [chat?.id])

  // Restore the exact scroll position for this account and conversation once its
  // message DOM has laid out. A saved bottom position stays pinned; a saved
  // reader position remains restored instead of being yanked back to new messages.
  useEffect(() => {
    const restoreKey = `${chat?.id || ''}:${user?.id || ''}`
    if (!restoreKey || restoredScrollChatRef.current === restoreKey) return undefined
    const frame = window.requestAnimationFrame(() => {
      const el = scrollRef.current
      if (!el) return
      const saved = readChatScrollPosition(chat.id, user?.id)
      if (saved == null) {
        pinnedRef.current = true
        scrollToBottom('auto')
      } else {
        el.scrollTop = Math.min(saved, Math.max(0, el.scrollHeight - el.clientHeight))
        pinnedRef.current = isPinnedToBottom(el)
      }
      restoredScrollChatRef.current = restoreKey
    })
    return () => window.cancelAnimationFrame(frame)
  }, [chat?.id, user?.id, messages, scrollToBottom])

  // A fresh message list (realtime sync, refetch, or a local append) clears the
  // attempt set so messages that failed before are retried once — never in a loop.
  useEffect(() => {
    decryptAttemptsRef.current = new Set()
  }, [messages])

  useEffect(() => {
    const pending = messages.filter((msg) => msg.encrypted && !decryptedMessages[msg.id] && !decryptAttemptsRef.current.has(msg.id))
    if (pending.length === 0) return
    pending.forEach((msg) => decryptAttemptsRef.current.add(msg.id))

    const controller = { cancelled: false }
    ;(async () => {
      const results = await Promise.all(
        pending.map(async (msg) => {
          try {
            return { id: msg.id, text: await decryptMessage(chat.id, msg.content, true) }
          } catch {
            return { id: msg.id, text: null }
          }
        })
      )
      if (controller.cancelled) return

      // Bounded self-heal: clear the attempt marker for the messages that failed
      // and retry them a few times with a delay, so a contact key that arrives
      // late (or is re-read after the cache is invalidated) heals on its own.
      const failed = results.filter((result) => result.text == null).map((result) => result.id)
      const retryable = []
      for (const id of failed) {
        const attempts = (decryptFailuresRef.current.get(id) || 0) + 1
        decryptFailuresRef.current.set(id, attempts)
        if (attempts <= MAX_DECRYPT_RETRIES) retryable.push(id)
      }
      if (retryable.length > 0) {
        if (decryptRetryTimerRef.current) clearTimeout(decryptRetryTimerRef.current)
        decryptRetryTimerRef.current = setTimeout(() => {
          decryptRetryTimerRef.current = null
          retryable.forEach((id) => decryptAttemptsRef.current.delete(id))
          setDecryptRetryTick((tick) => tick + 1)
        }, DECRYPT_RETRY_DELAY_MS)
      }
      setDecryptedMessages((prev) => {
        const next = { ...prev }
        // Only successes are cached; failures stay uncached and fall back to the
        // shared placeholder until a later retry succeeds.
        for (const { id, text } of results) if (text != null) next[id] = text
        return next
      })
    })()

    return () => {
      controller.cancelled = true
    }
  }, [messages, chat.id, decryptedMessages, decryptRetryTick])

  // Feed the newest decrypted body back to the contact list so its preview shows
  // the real text instead of a placeholder. Best-effort: only fires once this
  // thread has actually read the message on this device.
  useEffect(() => {
    let newest = null
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (isPreviewableMessage(messages[index])) { newest = messages[index]; break }
    }
    if (!newest || !newest.encrypted) return
    const text = decryptedMessages[newest.id]
    if (!text) return
    if (cacheChatPreviewText(chat.id, newest, text)) {
      window.dispatchEvent(new CustomEvent('nexus-chat:preview'))
    }
  }, [messages, decryptedMessages, chat.id])

  const handleSendMessage = useCallback(async (messageData) => {
    setSendError('')
    if (!user?.id) {
      setSendError('Sign in to send messages.')
      return false
    }
    if (!isChatServiceAvailable()) {
      setSendError('Message was not sent: the chat service is unavailable. Please try again when connected.')
      return false
    }

    const originalContent = messageData.content || messageData
    let content = originalContent
    const type = messageData.type || 'text'
    if (type === 'text') content = encodeReply(content, reply)
    const plaintextContent = content
    const encrypted = false

    const newMessage = {
      id: newId(),
      sender_id: String(user.id),
      content,
      plaintext: plaintextContent,
      type,
      encrypted,
      file_url: messageData.file_url || null,
      file_name: messageData.file_name || null,
      file_size: messageData.file_size || null,
      duration: messageData.duration || null,
      created_at: new Date().toISOString(),
    }

    if (encrypted) {
      setDecryptedMessages((prev) => ({
        ...prev,
        [newMessage.id]: plaintextContent,
      }))
    }

    try {
      await sendChatMessage(chat.id, newMessage)
      stopTyping()
      chatSounds.playSentPopSound()
      setReply(null)
      setMessages((prev) => prev.some((message) => message.id === newMessage.id) ? prev : [...prev, newMessage])
    } catch (error) {
      setSendError(error?.message || 'Message delivery failed. Please try again.')
      return false
    }
    return true
  }, [chat.id, user?.id, reply, stopTyping])

  const handleReact = useCallback(async (message, emoji) => {
    if (reacting) return
    setReacting(true)
    setSendError('')
    try {
      if (!user?.id) throw new Error('Sign in to react to messages.')
      const active = !(message.reactions || []).some(r => r.emoji === emoji && r.userId === String(user?.id))
      const event = await toggleMessageReaction(chat.id, message.id, emoji, user?.id, active)
      setMessages(prev => prev.some(m => m.id === event.id) ? prev : [...prev, event])
    } catch (error) { setSendError(error.message || 'Could not save this reaction.') }
    finally { setReacting(false) }
  }, [reacting, user?.id, chat.id])

  const visibleMessages = useMemo(() => {
    const query = search.trim().toLowerCase()
    return resolveMessages(messages)
      .map(message => ({
        ...message,
        plaintext: decryptedMessages[message.id] || normalizeMessageText(message) || null,
        content: message.encrypted
          ? (decryptedMessages[message.id] || normalizeMessageText(message) || '')
          : normalizeMessageText(message) || '',
      }))
      .filter(message => !query || decodeContent(message.content).text.toLowerCase().includes(query))
  }, [messages, decryptedMessages, search])

  const wallpaperStyle = useMemo(() => (
    wallpaper.url
      ? {
          backgroundImage: `url(${wallpaper.url})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          backgroundRepeat: 'repeat',
        }
       : { background: wallpaper.preview || 'hsl(var(--background))' }
  ), [wallpaper.url, wallpaper.preview])

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden overscroll-none bg-background">
      <div className="bg-card border-b border-border chat-page-x py-2 sm:py-3 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <ChatButton
            title="Back to chats"
            onClick={onBack}
            className="md:hidden p-2 hover:bg-muted rounded-full text-foreground flex-shrink-0"
          >
            <ArrowLeftIcon className="w-5 h-5" />
          </ChatButton>
          <div className="relative min-w-0">
            <button
              type="button"
              ref={menuTriggerRef}
              onClick={() => { if (peerId) setRecipientMenuOpen((open) => !open) }}
              disabled={!peerId}
              aria-haspopup={peerId ? 'menu' : undefined}
              aria-expanded={peerId ? recipientMenuOpen : undefined}
              aria-label={peerId ? `Contact options for ${peerName}` : undefined}
              title={peerId ? 'Contact options' : undefined}
              className="-mx-1 flex min-w-0 items-center gap-2 rounded-xl px-1 py-1 text-left transition enabled:hover:bg-muted/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
            >
              <div className="flex-shrink-0">
                <Avatar src={chat.avatar_url} alt={peerName} size="sm" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <h2 className="font-bold text-foreground truncate text-sm sm:text-base">{peerName}</h2>
                  {peerId && <VerificationBadge userId={peerId} className="w-4 h-4 flex-shrink-0" />}
                </div>
                <div className="flex min-w-0 items-center gap-1.5 text-xs sm:text-sm text-muted-foreground">
                  {chat.type !== 'group' && peerId && (
                    <span
                      aria-label={peerPresence.label}
                      className={`presence-dot ${peerPresence.dotClass}`}
                    />
                  )}
                  <p className="truncate">
                    {call?.state === 'connected'
                      ? 'On call'
                      : chat.type === 'group'
                        ? 'Group conversation'
                        : peerPresence.label}
                  </p>
                </div>
              </div>
            </button>

            {recipientMenuOpen && peerId && (
              <div
                ref={menuRef}
                role="menu"
                aria-label={`Actions for ${peerName}`}
                onKeyDown={onMenuKeyDown}
                className="chat-enter absolute left-0 top-full z-50 mt-2 w-60 overflow-hidden rounded-xl border border-border bg-card py-1 shadow-lg"
              >
                <MenuItem icon={UserRound} onClick={() => { setRecipientMenuOpen(false); setProfileOpen(true) }}>View profile</MenuItem>
                <MenuItem icon={MessageSquare} onClick={requestMessage}>Send message</MenuItem>
                <MenuItem icon={Phone} disabled={Boolean(call)} onClick={() => { setRecipientMenuOpen(false); startCall(false) }}>Voice call</MenuItem>
                {videoSupported && (
                  <MenuItem icon={Video} disabled={Boolean(call)} onClick={() => { setRecipientMenuOpen(false); startCall(true) }}>Video call</MenuItem>
                )}
                <MenuItem icon={Archive} onClick={handleArchive}>Archive conversation</MenuItem>
                <div className="my-1 h-px bg-border" />
                <MenuItem icon={recipientBlocked ? UserCheck : UserX} tone="danger" onClick={handleBlockToggle}>
                  {recipientBlocked ? 'Unblock user' : 'Block user'}
                </MenuItem>
                <MenuItem icon={Flag} tone="danger" onClick={() => { setRecipientMenuOpen(false); setReportOpen(true) }}>Report user</MenuItem>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
          <ChatButton title="Search conversation" aria-expanded={showSearch} onClick={() => { setShowSearch(!showSearch); setSearch('') }} className="w-9"><Search className="w-5 h-5" /></ChatButton>
          <ChatButton
            onClick={() => startCall(false)}
            disabled={!peerId || Boolean(call)}
            className="p-2 hover:bg-muted rounded-full text-foreground disabled:opacity-50 transition"
            title={peerId ? 'Start voice call' : 'Only available in one-to-one chats'}
          >
            <PhoneIcon className="w-5 h-5" />
          </ChatButton>
          {videoSupported && (
            <ChatButton
              onClick={() => startCall(true)}
              disabled={!peerId || Boolean(call)}
              className="p-2 hover:bg-muted rounded-full text-foreground disabled:opacity-50 transition"
              title={peerId ? 'Start video call' : 'Only available in one-to-one chats'}
            >
              <Video className="w-5 h-5" />
            </ChatButton>
          )}
        </div>
      </div>

      {menuError && <p role="alert" className="border-b border-destructive/30 bg-destructive/10 chat-page-x py-2 text-sm text-destructive break-words">{menuError}</p>}

      {showSearch && <div className="flex items-center gap-2 chat-page-x py-3 bg-card border-b border-border chat-enter"><Search className="w-4 h-4 text-muted-foreground" /><input autoFocus type="search" enterKeyHint="search" autoComplete="off" spellCheck="false" aria-label="Search messages" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search messages" className="flex-1 min-w-0 bg-muted text-foreground px-3 py-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-ring" /><ChatButton title="Close search" onClick={() => { setSearch(''); setShowSearch(false) }} className="w-9"><X className="w-4 h-4" /></ChatButton></div>}
      <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden" style={wallpaperStyle}>
        <div className="absolute inset-0 bg-card/60 pointer-events-none" />
        <div className="relative h-full flex flex-col min-h-0">
          <div ref={scrollRef} onScroll={handleListScroll} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y chat-page-x py-5 space-y-3 sm:space-y-4 scroll-smooth">
            {visibleMessages.length === 0 ? (
              <div className="h-full flex items-center justify-center">
                <div className="text-center">
                  <MessageCircle className="w-10 h-10 text-primary mx-auto mb-3" /><p className="text-foreground font-medium text-sm">{search ? 'No matching messages' : 'No messages yet'}</p>
                  <p className="text-muted-foreground text-xs mt-1">Start a conversation</p>
                </div>
              </div>
            ) : (
              visibleMessages.map((message, index) => {
                // One conversation spans many days, so a day pill ("Today",
                // "Yesterday", a weekday…) opens each new calendar day.
                const dayKey = messageDayKey(message.created_at)
                const showDay = Boolean(dayKey) && dayKey !== messageDayKey(visibleMessages[index - 1]?.created_at)
                return (
                  <Fragment key={message.id}>
                    {showDay && (
                      <div className="flex justify-center py-0.5">
                        <span className="rounded-full bg-card/90 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground shadow-sm">
                          {formatMessageDay(message.created_at)}
                        </span>
                      </div>
                    )}
                    <MessageBubble
                      message={message}
                      userId={user?.id}
                      onReact={handleReact}
                      onReply={setReply}
                      reacting={reacting}
                      receiptsEnabled={readReceiptsEnabled}
                      onCallBack={startCall}
                      videoSupported={videoSupported}
                      isOwn={String(message.sender_id) === String(user?.id) || message.sender_id === 'me'}
                    />
                  </Fragment>
                )
              })
            )}
            {typingUsers.length > 0 && <TypingIndicator users={typingUsers} />}
            {/* Trailing spacer so the newest message never sits flush against the composer. */}
            <div aria-hidden="true" />
          </div>
        </div>
      </div>

      {sendError && <p role="alert" className="border-t border-destructive/30 bg-destructive/10 chat-page-x py-2 text-sm text-destructive break-words">{sendError}</p>}
      <div ref={composerRef} data-chat-composer className="relative z-20 flex-shrink-0 touch-none overscroll-none">
        <MessageInput
          onSendMessage={handleSendMessage}
          onTypingChange={(typing) => { if (typing) notifyTyping(); else stopTyping() }}
          reply={reply}
          onCancelReply={() => setReply(null)}
          chatId={chat.id}
          focusSignal={focusSignal}
        />
      </div>

      {profileOpen && peerId && (
        <ContactInfoDialog
          peerId={peerId}
          name={peerName}
          avatarUrl={chat.avatar_url}
          encrypted={Boolean(chat.encrypted)}
          onClose={() => setProfileOpen(false)}
        />
      )}
      {reportOpen && peerId && (
        <ReportDialog
          targetType="member"
          targetId={peerId}
          targetLabel={peerName}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  )
}
