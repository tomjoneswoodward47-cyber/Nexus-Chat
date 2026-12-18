import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { chatSounds } from '../lib/chatSounds'

export interface TypingUser {
  userId: string
  name: string
  isTyping: true
}

interface UseTypingBroadcastOptions {
  conversationId?: string
  currentUserId?: string
  displayName?: string
  initialQuietMs?: number
  staleAfterMs?: number
  heartbeatMs?: number
  idleMs?: number
}

export function useTypingBroadcast({
  conversationId,
  currentUserId,
  displayName,
  initialQuietMs = 800,
  staleAfterMs = 4000,
  heartbeatMs = 1200,
  idleMs = 2000,
}: UseTypingBroadcastOptions) {
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([])
  const channelRef = useRef<any>(null)
  const subscribedAtRef = useRef(0)
  const subscribedRef = useRef(false)
  const lastHeartbeatRef = useRef(0)
  const idleTimerRef = useRef<any>(null)
  const expiryTimersRef = useRef<Map<string, any>>(new Map())
  const typingUsersRef = useRef<Map<string, TypingUser>>(new Map())

  const publishTyping = useCallback((isTyping: boolean) => {
    if (!channelRef.current || !subscribedRef.current || !conversationId || !currentUserId) return
    void channelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: {
        userId: String(currentUserId),
        name: displayName || 'User',
        isTyping,
        sentAt: Date.now(),
      },
    })
  }, [conversationId, currentUserId, displayName])

  const stopTyping = useCallback(() => {
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    publishTyping(false)
  }, [publishTyping])

  const notifyTyping = useCallback(() => {
    const now = Date.now()
    if (now - lastHeartbeatRef.current >= heartbeatMs) {
      lastHeartbeatRef.current = now
      publishTyping(true)
    }
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current)
    idleTimerRef.current = setTimeout(() => {
      idleTimerRef.current = null
      publishTyping(false)
    }, idleMs)
  }, [heartbeatMs, idleMs, publishTyping])

  const clearTypingUser = useCallback((userId: string) => {
    const timer = expiryTimersRef.current.get(userId)
    if (timer) clearTimeout(timer)
    expiryTimersRef.current.delete(userId)
    if (!typingUsersRef.current.has(userId)) return
    typingUsersRef.current.delete(userId)
    setTypingUsers(Array.from(typingUsersRef.current.values()))
  }, [])

  useEffect(() => {
    typingUsersRef.current.clear()
    for (const timer of expiryTimersRef.current.values()) clearTimeout(timer)
    expiryTimersRef.current.clear()
    setTypingUsers([])
    subscribedRef.current = false
    subscribedAtRef.current = 0
    lastHeartbeatRef.current = 0

    const realtime = supabase
    if (!realtime || !conversationId || !currentUserId) return () => {}

    const channelName = `chat:${conversationId}:typing`
    const channel = realtime.channel(channelName, { config: { broadcast: { self: false } } })
    channelRef.current = channel

    channel
      .on('broadcast', { event: 'typing' }, ({ payload }: any) => {
        const userId = String(payload?.userId || '')
        if (!userId || userId === String(currentUserId)) return
        const sentAt = Number(payload?.sentAt)
        if (!Number.isFinite(sentAt) || sentAt <= 0) return
        if (sentAt < subscribedAtRef.current) return
        if (subscribedAtRef.current && Date.now() - subscribedAtRef.current < initialQuietMs) return

        if (payload?.isTyping !== true) {
          clearTypingUser(userId)
          return
        }

        const previousTimer = expiryTimersRef.current.get(userId)
        if (previousTimer) clearTimeout(previousTimer)
        const name = String(payload?.name || '').trim() || 'User'
        typingUsersRef.current.set(userId, { userId, name, isTyping: true })
        setTypingUsers(Array.from(typingUsersRef.current.values()))

        const timer = setTimeout(() => clearTypingUser(userId), staleAfterMs)
        expiryTimersRef.current.set(userId, timer)
        chatSounds.playTypingSound()
      })
      .subscribe((status: string) => {
        if (status === 'SUBSCRIBED') {
          subscribedAtRef.current = Date.now()
          subscribedRef.current = true
        }
      })

    return () => {
      stopTyping()
      subscribedRef.current = false
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
      for (const timer of expiryTimersRef.current.values()) clearTimeout(timer)
      expiryTimersRef.current.clear()
      typingUsersRef.current.clear()
      setTypingUsers([])
      try { realtime.removeChannel(channel) } catch { /* channel already removed */ }
      channelRef.current = null
    }
  }, [conversationId, currentUserId, clearTypingUser, initialQuietMs, staleAfterMs, stopTyping])

  return { typingUsers, notifyTyping, stopTyping }
}
