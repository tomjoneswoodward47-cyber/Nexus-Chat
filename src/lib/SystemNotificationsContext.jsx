import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAuth } from './authContextState'
import {
  isSystemNotificationsAvailable,
  listNotificationReads,
  listSystemNotifications,
  markNotificationRead,
  markNotificationsRead,
  subscribeSystemNotifications,
} from './systemNotifications'

// App-wide store for the member's system notifications. A single provider keeps
// the nav badge, the notifications page and any future consumer in sync from one
// realtime channel instead of each opening its own subscription.
const SystemNotificationsContext = createContext({
  notifications: [],
  readIds: new Set(),
  unreadCount: 0,
  loading: true,
  error: '',
  refresh: async () => {},
  markRead: async () => {},
  markAllRead: async () => {},
  isRead: () => false,
})

export function SystemNotificationsProvider({ children }) {
  const { user } = useAuth()
  const userId = user?.id
  const [notifications, setNotifications] = useState([])
  const [readIds, setReadIds] = useState(() => new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    if (!userId || !isSystemNotificationsAvailable()) {
      setNotifications([])
      setReadIds(new Set())
      setLoading(false)
      return
    }
    try {
      const [items, reads] = await Promise.all([
        listSystemNotifications(),
        listNotificationReads(userId),
      ])
      setNotifications(items)
      setReadIds(reads)
      setError('')
    } catch (err) {
      setError(err?.message || 'System notifications could not be loaded.')
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    if (!userId) return undefined
    return subscribeSystemNotifications(() => { refresh() })
  }, [userId, refresh])

  const markRead = useCallback(async (notificationId) => {
    if (!userId || !notificationId) return
    setReadIds((prev) => {
      if (prev.has(notificationId)) return prev
      const next = new Set(prev)
      next.add(notificationId)
      return next
    })
    try {
      await markNotificationRead({ userId, notificationId })
    } catch {
      // A failed write only means the badge may reappear; the optimistic state
      // keeps the reading experience smooth.
    }
  }, [userId])

  const markAllRead = useCallback(async () => {
    if (!userId) return
    const ids = notifications.map((item) => item.id)
    setReadIds(new Set(ids))
    try {
      await markNotificationsRead({ userId, notificationIds: ids })
    } catch {
      // Same as above: the next refresh reconciles from the server.
    }
  }, [userId, notifications])

  const value = useMemo(() => ({
    notifications,
    readIds,
    unreadCount: notifications.reduce((count, item) => (readIds.has(item.id) ? count : count + 1), 0),
    loading,
    error,
    refresh,
    markRead,
    markAllRead,
    isRead: (id) => readIds.has(id),
  }), [notifications, readIds, loading, error, refresh, markRead, markAllRead])

  return (
    <SystemNotificationsContext.Provider value={value}>
      {children}
    </SystemNotificationsContext.Provider>
  )
}

export function useSystemNotifications() {
  return useContext(SystemNotificationsContext)
}
