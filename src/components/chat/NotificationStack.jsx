import { BellIcon, XMarkIcon } from '@heroicons/react/24/solid'
import { useCallback, useEffect, useState } from 'react'

const AUTO_DISMISS_MS = 5000
const MAX_VISIBLE = 4

export default function NotificationStack() {
  const [notifications, setNotifications] = useState([])

  const dismiss = useCallback((id) => {
    setNotifications((prev) => prev.filter((item) => item.id !== id))
  }, [])

  useEffect(() => {
    const timers = new Map()

    const scheduleDismiss = (id) => {
      const timer = window.setTimeout(() => {
        timers.delete(id)
        setNotifications((prev) => prev.filter((item) => item.id !== id))
      }, AUTO_DISMISS_MS)
      timers.set(id, timer)
    }

    const handleNotification = (event) => {
      const detail = event.detail || {}
      const id = detail.id || `${Date.now()}-${Math.random()}`
      const next = {
        id,
        title: detail.title || 'New activity',
        preview: detail.preview || detail.body || 'You received a new update.',
        avatarUrl: detail.avatarUrl || '/logo-192.png',
        type: detail.type || 'message',
        url: detail.url,
      }

      // An update swaps a still-visible entry in place (no sound, no re-add), so a
      // decrypted preview replaces the encrypted placeholder without resurrecting a
      // notification the user already dismissed.
      if (detail.update) {
        setNotifications((prev) => (
          prev.some((item) => item.id === id)
            ? prev.map((item) => (item.id === id ? next : item))
            : prev
        ))
        return
      }

      setNotifications((prev) => {
        const withoutDuplicate = prev.filter((item) => item.id !== id)
        return [...withoutDuplicate, next].slice(-MAX_VISIBLE)
      })
      scheduleDismiss(id)
    }

    window.addEventListener('nexus:incoming-notification', handleNotification)
    window.addEventListener('nexus:system-notification', handleNotification)

    return () => {
      window.removeEventListener('nexus:incoming-notification', handleNotification)
      window.removeEventListener('nexus:system-notification', handleNotification)
      for (const timer of timers.values()) window.clearTimeout(timer)
    }
  }, [])

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Notifications"
      className="pointer-events-none fixed inset-y-0 right-0 z-[70] flex items-center justify-end pr-3 sm:pr-6"
    >
      <div className="flex w-[min(20rem,calc(100vw-1.5rem))] flex-col gap-3">
        {notifications.map((notification, index) => (
          <div
            key={notification.id}
            className="pointer-events-auto animate-[slide-in_320ms_ease-out] rounded-[20px] border border-border bg-popover/95 p-3 text-popover-foreground shadow-[0_24px_70px_hsl(var(--foreground)/0.22)] backdrop-blur-xl"
            style={{ animationDelay: `${index * 40}ms` }}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
                {notification.avatarUrl ? (
                  <img src={notification.avatarUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <BellIcon className="h-5 w-5 text-primary" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold">{notification.title}</p>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] uppercase tracking-[0.24em] text-muted-foreground">
                    {notification.type}
                  </span>
                </div>
                <p className="mt-1 line-clamp-3 text-sm leading-6 text-muted-foreground">{notification.preview}</p>
              </div>
              <button
                type="button"
                onClick={() => dismiss(notification.id)}
                aria-label="Dismiss notification"
                className="shrink-0 rounded-full p-1 text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
