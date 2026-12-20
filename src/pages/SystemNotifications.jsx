import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import { useSystemNotifications } from '../lib/SystemNotificationsContext'
import { formatExactTime, formatTimeAgo } from '../lib/relativeTime'
import { NOTIFICATION_CATEGORIES } from '../lib/systemNotifications'

// Each category maps to a registry glyph so the list stays scannable.
const CATEGORY_ICON = {
  announcement: 'megaphone',
  update: 'rocket',
  maintenance: 'maintenance',
  security: 'verification',
  general: 'bell',
}

// Level drives the accent colour; the tokens below keep WCAG AA contrast in
// both themes (deeper text shades on tinted chips).
const LEVEL_STYLE = {
  info: { chip: 'bg-primary/10 text-primary', dot: 'bg-primary' },
  success: { chip: 'bg-emerald-500/10 text-emerald-800', dot: 'bg-emerald-500' },
  warning: { chip: 'bg-amber-500/10 text-amber-900', dot: 'bg-amber-500' },
  critical: { chip: 'bg-destructive/10 text-destructive', dot: 'bg-destructive' },
}

function categoryLabel(id) {
  return NOTIFICATION_CATEGORIES.find((entry) => entry.id === id)?.label || 'Announcement'
}

function NotificationCard({ item, unread, now, onRead }) {
  const style = LEVEL_STYLE[item.level] || LEVEL_STYLE.info
  const isExternal = item.ctaUrl && !item.ctaUrl.startsWith('/')
  return (
    <article
      onClick={() => { if (unread) onRead(item.id) }}
      className={`nx-card relative overflow-hidden rounded-2xl border bg-card p-4 shadow-sm transition-shadow hover:shadow-md sm:p-5 ${unread ? 'cursor-pointer border-primary/40' : 'border-border'}`}
    >
      {unread && <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${style.dot}`} />}
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${style.chip}`}>
          <Icon name={CATEGORY_ICON[item.category] || 'bell'} size="md" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-[15px] font-semibold text-foreground">{item.title}</h2>
            {unread && <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-foreground">New</span>}
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span className={`rounded-full px-2 py-0.5 font-semibold ${style.chip}`}>{categoryLabel(item.category)}</span>
            <span aria-hidden="true">·</span>
            <span title={`Posted ${formatExactTime(item.publishedAt)}`}>{formatTimeAgo(item.publishedAt, now)}</span>
          </p>
          {item.body && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{item.body}</p>}
          {item.ctaUrl && (
            isExternal ? (
              <a href={item.ctaUrl} target="_blank" rel="noopener noreferrer" onClick={() => onRead(item.id)} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
                {item.ctaLabel || 'Learn more'} <span aria-hidden="true">↗</span>
              </a>
            ) : (
              <Link to={item.ctaUrl} onClick={() => onRead(item.id)} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
                {item.ctaLabel || 'Learn more'} <span aria-hidden="true">→</span>
              </Link>
            )
          )}
        </div>
      </div>
    </article>
  )
}

export default function SystemNotifications() {
  const { notifications, loading, error, refresh, isRead, markRead, markAllRead } = useSystemNotifications()
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const unreadCount = useMemo(
    () => notifications.reduce((count, item) => (isRead(item.id) ? count : count + 1), 0),
    [notifications, isRead],
  )

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-8">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-5">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <Icon name="bell" size="lg" className="text-primary" />
            System notifications
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">App updates, maintenance notices and other announcements from the team.</p>
        </div>
        {unreadCount > 0 && (
          <button
            onClick={() => { void markAllRead() }}
            className="rounded-xl border border-border px-3.5 py-2 text-sm font-medium text-foreground transition hover:bg-muted"
          >
            Mark all as read
          </button>
        )}
      </header>

      {error && (
        <p role="status" className="mt-4 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}

      <div className="mt-5 space-y-3">
        {loading && !notifications.length ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2].map((key) => <div key={key} className="h-28 animate-pulse rounded-2xl border border-border bg-muted/40" />)}
          </div>
        ) : notifications.length ? (
          notifications.map((item) => (
            <NotificationCard
              key={item.id}
              item={item}
              unread={!isRead(item.id)}
              now={now}
              onRead={markRead}
            />
          ))
        ) : (
          <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
            <Icon name="bell" size="xl" className="mx-auto text-muted-foreground" />
            <p className="mt-3 font-medium text-foreground">No notifications yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Announcements and app updates will appear here.</p>
          </div>
        )}
      </div>
    </div>
  )
}
