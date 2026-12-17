import { useEffect, useState } from 'react'

// One shared clock for relative timestamps. Reading `now` from a single interval
// keeps every visible timestamp ticking without starting a timer per component.
export function useNow(intervalMs = 30000) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let id = null
    const update = () => setNow(Date.now())
    const start = () => {
      if (id) clearInterval(id)
      id = setInterval(update, intervalMs)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        update()
        start()
      } else if (id) {
        clearInterval(id)
        id = null
      }
    }
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      start()
    }
    document?.addEventListener?.('visibilitychange', onVisibility)
    return () => {
      if (id) clearInterval(id)
      document?.removeEventListener?.('visibilitychange', onVisibility)
    }
  }, [intervalMs])

  return now
}

export default useNow
