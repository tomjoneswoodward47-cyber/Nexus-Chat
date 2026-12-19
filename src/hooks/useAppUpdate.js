import { useCallback, useEffect, useRef, useState } from 'react'
import { isNativeApp } from '../lib/appDownloads'
import {
  DEFAULT_POLL_INTERVAL_MS,
  checkForUpdate,
  currentAppVersion,
  isUpdateSkipped,
  writeSkippedVersion,
} from '../lib/appUpdate'

// Polls for a newer release while the app is open and exposes the result for a
// non-intrusive prompt. Gated to the native shell by default, so a plain web
// visit never triggers a network call or a dialog.
export function useAppUpdate(options = {}) {
  const { enabled, pollIntervalMs = DEFAULT_POLL_INTERVAL_MS } = options
  const active = typeof enabled === 'boolean'
    ? enabled
    : typeof window !== 'undefined' && isNativeApp()

  const [state, setState] = useState({ status: 'idle', release: null, message: '' })
  const disposed = useRef(false)

  const check = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'checking' }))
    const result = await checkForUpdate({ currentVersion: currentAppVersion() })
    if (disposed.current) return result
    if (!result.ok) {
      setState({ status: 'error', release: null, message: result.message })
      return result
    }
    if (result.updateAvailable && !isUpdateSkipped(result.release.version)) {
      setState({ status: 'available', release: result.release, message: '' })
    } else {
      setState({ status: 'up-to-date', release: result.release, message: '' })
    }
    return result
  }, [])

  useEffect(() => {
    disposed.current = false
    if (!active) return undefined
    check()
    if (!pollIntervalMs) return undefined
    const timer = setInterval(check, pollIntervalMs)
    return () => {
      disposed.current = true
      clearInterval(timer)
    }
  }, [active, pollIntervalMs, check])

  // "Skip this version" remembers the release so it is not raised again.
  const skip = useCallback(() => {
    setState((prev) => {
      if (prev.release) writeSkippedVersion(prev.release.version)
      return { status: 'idle', release: null, message: '' }
    })
  }, [])

  // "Later" just hides the prompt for this session.
  const dismiss = useCallback(() => {
    setState((prev) => ({ ...prev, status: 'idle' }))
  }, [])

  return { ...state, active, check, skip, dismiss }
}
