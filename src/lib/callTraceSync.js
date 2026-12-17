// Outbox for call traces. Drains the durable local buffer (callTrace.js) into
// public.call_traces whenever the device has connectivity, then marks each
// session synced so it is never uploaded twice. Uploads are idempotent upserts
// keyed on (user_id, call_id), so re-sending a session that was only partially
// delivered simply replaces the previous row with the complete timeline.
//
// Everything here is best-effort: a trace is diagnostic data, so no sync
// failure may ever surface to the caller, interrupt a call, or throw. When the
// device is offline the outbox is a no-op and the sessions stay in the local
// buffer until connectivity returns (the `online` listener flushes them).

import { supabase } from './supabase.js'
import { isAppwriteAuthEnabled } from './appwrite.js'
import { traceToRow } from './callTrace.js'

export const TRACE_TABLE = 'call_traces'
// Batch ceiling keeps a long-offline backlog from becoming one huge request.
export const TRACE_SYNC_BATCH = 25
// How often a live call's growing timeline is pushed while it is in progress.
export const TRACE_SYNC_INTERVAL_MS = 30000
export const TRACE_SYNC_MAX_RETRIES = 3
export const TRACE_SYNC_RETRY_DELAY_MS = 5000

let syncStatus = {
  lastError: null,
  failureCount: 0,
  consecutiveFailures: 0,
  retryCount: 0,
  retryLimitReached: false,
}

export function getCallTraceSyncStatus() {
  return { ...syncStatus }
}

function emitSyncFailure(error) {
  if (typeof window === 'undefined') return
  try {
    window.dispatchEvent(new CustomEvent('nexus:sync-error', {
      detail: { key: 'call-traces', message: 'Call diagnostics could not be synced.', error },
    }))
  } catch {
    // Status reporting must never disturb the call lifecycle.
  }
}

export function isOnline() {
  // Absent `navigator` (SSR/tests) is treated as online so the store can be
  // flushed from environments without a network status API.
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

/**
 * Uploads every pending trace for `userId` and marks the delivered ones synced.
 * Never throws. Returns a small result summary for logging/tests.
 *
 * @param {ReturnType<import('./callTrace.js').createCallTraceStore>} store
 * @param {{ client?: object | null, userId?: string | null, online?: boolean }} [options]
 */
export async function flushCallTraces(store, { client = supabase, userId, online = isOnline() } = {}) {
  if (!store || !client || !userId) return { synced: 0, pending: store?.listPending?.().length || 0, failed: 0, errors: [], skipped: true }
  // With Appwrite auth there is no Supabase session, so `auth.uid()` is null and
  // the RLS policy would reject the write. Traces stay in the local buffer until
  // the surface is migrated to the Appwrite gateway.
  if (isAppwriteAuthEnabled()) return { synced: 0, pending: store.listPending().length, failed: 0, errors: [], skipped: true }
  if (!online) return { synced: 0, pending: store.listPending().length, failed: 0, errors: [], skipped: true }

  const pending = store.listPending().slice(0, TRACE_SYNC_BATCH)
  if (!pending.length) return { synced: 0, pending: 0, failed: 0, errors: [] }

  const delivered = []
  const failures = []
  for (const session of pending) {
    try {
      const { error } = await client
        .from(TRACE_TABLE)
        .upsert(traceToRow(session, userId), { onConflict: 'user_id,call_id' })
      if (!error) delivered.push(session.callId)
      else failures.push({ callId: session.callId, error: error?.message || String(error) })
    } catch (error) {
      failures.push({ callId: session.callId, error: error?.message || String(error) })
    }
  }

  if (delivered.length) store.markSynced(delivered)
  return {
    synced: delivered.length,
    pending: store.listPending().length,
    failed: failures.length,
    errors: failures,
  }
}

/**
 * Starts periodic outbox draining plus an immediate flush when connectivity
 * returns or the app is foregrounded again. Returns a disposer.
 *
 * @param {ReturnType<import('./callTrace.js').createCallTraceStore>} store
 * @param {{ getUserId: () => string | null | undefined, client?: object | null,
 *          intervalMs?: number }} options
 */
export function startCallTraceSync(store, { getUserId, client = supabase, intervalMs = TRACE_SYNC_INTERVAL_MS } = {}) {
  let retryTimer = null
  let inFlight = false
  let inFlightPromise = null

  const resetRetryLock = () => {
    if (retryTimer) {
      globalThis.clearTimeout(retryTimer)
      retryTimer = null
    }
    syncStatus = {
      ...syncStatus,
      consecutiveFailures: 0,
      retryCount: 0,
      retryLimitReached: false,
    }
  }

  const scheduleRetry = () => {
    if (retryTimer || syncStatus.retryCount >= TRACE_SYNC_MAX_RETRIES) {
      syncStatus.retryLimitReached = true
      return
    }
    syncStatus.retryLimitReached = false
    syncStatus.retryCount += 1
    retryTimer = globalThis.setTimeout(() => {
      retryTimer = null
      void flush()
    }, TRACE_SYNC_RETRY_DELAY_MS)
  }

  const flush = () => {
    if (inFlight) return inFlightPromise
    inFlight = true
    inFlightPromise = (async () => {
      let result
      try {
        result = await flushCallTraces(store, { client, userId: getUserId?.() })
      } catch (error) {
        result = { synced: 0, pending: store?.listPending?.().length || 0, failed: 1, errors: [{ error: error?.message || String(error) }] }
      }

      if (result.failed > 0) {
        const lastError = result.errors?.[0]?.error || 'Call trace sync failed.'
        syncStatus = {
          ...syncStatus,
          lastError,
          failureCount: syncStatus.failureCount + result.failed,
          consecutiveFailures: syncStatus.consecutiveFailures + 1,
        }
        console.warn('Call diagnostics sync failed; they remain queued for retry.', lastError)
        emitSyncFailure(lastError)
        scheduleRetry()
      } else if (result.synced > 0 || result.pending === 0) {
        syncStatus = {
          lastError: null,
          failureCount: syncStatus.failureCount,
          consecutiveFailures: 0,
          retryCount: 0,
          retryLimitReached: false,
        }
        if (retryTimer) {
          globalThis.clearTimeout(retryTimer)
          retryTimer = null
        }
      }
      return result
    })().finally(() => {
      inFlight = false
      inFlightPromise = null
    })
    return inFlightPromise
  }
  const timer = globalThis.setInterval(() => { void flush() }, intervalMs)

  const onWake = () => {
    resetRetryLock()
    void flush()
  }
  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') onWake()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onWake)
    window.addEventListener('focus', onWake)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
  }

  // Drain anything left over from a previous session as soon as we boot.
  flush()

  return () => {
    globalThis.clearInterval(timer)
    if (retryTimer) {
      globalThis.clearTimeout(retryTimer)
      retryTimer = null
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onWake)
      window.removeEventListener('focus', onWake)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    }
  }
}
