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

  if (online) {
    return { state: 'online', label: 'Online', dotClass: 'presence-online' }
  }

  if (!seenValid) {
    return { state: 'offline', label: 'Offline', dotClass: 'presence-offline' }
  }

  if (age < 60 * 1000) {
    return { state: 'recent', label: 'Last seen just now', dotClass: 'presence-recent' }
  }
  if (age < 60 * 60 * 1000) {
    const minutes = Math.floor(age / (60 * 1000))
    return { state: 'recent', label: `${minutes}${minutes === 1 ? 'min' : 'mins'} ago`, dotClass: 'presence-recent' }
  }
  if (age < 24 * 60 * 60 * 1000) {
    const hours = Math.floor(age / (60 * 60 * 1000))
    return { state: 'recent', label: `${hours}${hours === 1 ? 'hr' : 'hrs'} ago`, dotClass: 'presence-recent' }
  }

  if (age === 24 * 60 * 60 * 1000) {
    return { state: 'recent', label: '24hrs ago', dotClass: 'presence-recent' }
  }

  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameLocalDay(seenAt, yesterday)) {
    return { state: 'offline', label: `Last seen Yesterday at ${formatTime(seenAt)}`, dotClass: 'presence-offline' }
  }

  const dayAge = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    - new Date(seenAt.getFullYear(), seenAt.getMonth(), seenAt.getDate()).getTime()) / (24 * 60 * 60 * 1000))
  if (dayAge >= 2 && dayAge <= 6) {
    const weekday = seenAt.toLocaleDateString([], { weekday: 'long' })
    return { state: 'offline', label: `Last seen ${weekday} at ${formatTime(seenAt)}`, dotClass: 'presence-offline' }
  }
  if (dayAge >= 7) {
    const date = seenAt.toLocaleDateString([], { month: 'short', day: 'numeric' })
    return { state: 'offline', label: `Last seen ${date} at ${formatTime(seenAt)}`, dotClass: 'presence-offline' }
  }

  return {
    state: 'offline',
    label: `Last seen ${seenAt.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${formatTime(seenAt)}`,
    dotClass: 'presence-offline',
  }
}

let presenceSyncDisposer = null

export function startPresenceSync(client) {
  if (!client) return () => {}
  if (presenceSyncDisposer) return presenceSyncDisposer

  let disposed = false
  const heartbeat = (online) => {
    if (disposed) return
    Promise.resolve(client.rpc('heartbeat_member_presence', { p_online: online }))
      .catch((error) => {
        console.warn('Could not update member presence:', error?.message || error)
      })
  }
  const sync = () => heartbeat(typeof document !== 'undefined' && document.visibilityState === 'visible')
  const onVisibility = () => heartbeat(
    typeof document !== 'undefined' && document.visibilityState === 'visible',
  )
  const onPageHide = () => heartbeat(false)
  const onBeforeUnload = () => heartbeat(false)

  sync()
  const interval = typeof window !== 'undefined'
    ? window.setInterval(sync, 15000)
    : null
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide)
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', onBeforeUnload)

  const dispose = () => {
    if (disposed) return
    disposed = true
    if (interval) window.clearInterval(interval)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide)
    if (typeof window !== 'undefined') window.removeEventListener('beforeunload', onBeforeUnload)
    heartbeat(false)
  }

  presenceSyncDisposer = dispose
  return () => {
    dispose()
    if (presenceSyncDisposer === dispose) presenceSyncDisposer = null
  }
}
