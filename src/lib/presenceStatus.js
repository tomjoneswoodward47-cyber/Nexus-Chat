const RECENT_WINDOW_MS = 15 * 60 * 1000
const ONLINE_WINDOW_MS = 2 * 60 * 1000

function sameLocalDay(left, right) {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate()
}

function formatTime(date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function formatPresenceStatus({ online = false, lastSeen = null } = {}, now = new Date()) {
  const seenAt = lastSeen ? new Date(lastSeen) : null
  const seenValid = seenAt && Number.isFinite(seenAt.getTime())
  const age = seenValid ? Math.max(0, now.getTime() - seenAt.getTime()) : Number.POSITIVE_INFINITY

  if (online && age <= ONLINE_WINDOW_MS) {
    return { state: 'online', label: 'Online', dotClass: 'presence-online' }
  }

  if (seenValid && age <= RECENT_WINDOW_MS) {
    return { state: 'recent', label: 'last seen recently', dotClass: 'presence-recent' }
  }

  if (!seenValid) {
    return { state: 'offline', label: 'Offline', dotClass: 'presence-offline' }
  }

  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)

  if (sameLocalDay(seenAt, now)) {
    return { state: 'offline', label: `last seen today ${formatTime(seenAt)}`, dotClass: 'presence-offline' }
  }
  if (sameLocalDay(seenAt, yesterday)) {
    return { state: 'offline', label: `last seen yesterday ${formatTime(seenAt)}`, dotClass: 'presence-offline' }
  }

  const date = seenAt.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return {
    state: 'offline',
    label: `last seen ${date} at ${formatTime(seenAt)}`,
    dotClass: 'presence-offline',
  }
}
