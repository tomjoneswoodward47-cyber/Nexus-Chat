import { useMemo } from 'react'
import { useNow } from '../lib/useNow'
import { formatPresenceStatus } from '../lib/presenceStatus'

export function useLastSeenStatus({ online = false, lastSeen = null } = {}, intervalMs = 30000) {
  const now = useNow(intervalMs)
  return useMemo(
    () => formatPresenceStatus({ online, lastSeen }, new Date(now)),
    [online, lastSeen, now],
  )
}

export default useLastSeenStatus
