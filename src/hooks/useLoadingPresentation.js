import { useEffect, useRef, useState } from 'react'

export const MIN_LOADING_PRESENTATION_MS = 800
export const LOADING_EXIT_MS = 180

export function getLoadingExitDelay(startedAt, now = Date.now(), minimumMs = MIN_LOADING_PRESENTATION_MS) {
  return Math.max(0, minimumMs - (now - startedAt))
}

export function useLoadingPresentation(
  loading,
  { minimumMs = MIN_LOADING_PRESENTATION_MS, exitMs = LOADING_EXIT_MS } = {},
) {
  const [phase, setPhase] = useState(() => (loading ? 'visible' : 'hidden'))
  const startedAt = useRef(loading ? Date.now() : null)

  useEffect(() => {
    let timer
    if (loading) {
      if (phase === 'hidden') startedAt.current = Date.now()
      if (phase !== 'visible') setPhase('visible')
      return undefined
    }

    if (phase === 'visible') {
      const start = startedAt.current ?? Date.now()
      timer = setTimeout(() => setPhase('exiting'), getLoadingExitDelay(start, Date.now(), minimumMs))
    } else if (phase === 'exiting') {
      timer = setTimeout(() => {
        startedAt.current = null
        setPhase('hidden')
      }, exitMs)
    }

    return () => clearTimeout(timer)
  }, [loading, phase, minimumMs, exitMs])

  return { visible: phase !== 'hidden', exiting: phase === 'exiting' }
}
