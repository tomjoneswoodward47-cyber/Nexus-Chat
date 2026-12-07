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
  if (!store || !client || !userId) return { synced: 0, pending: store?.listPending?.().length || 0, skipped: true }
  // With Appwrite auth there is no Supabase session, so `auth.uid()` is null and
  // the RLS policy would reject the write. Traces stay in the local buffer until
  // the surface is migrated to the Appwrite gateway.
  if (isAppwriteAuthEnabled()) return { synced: 0, pending: store.listPending().length, skipped: true }
  if (!online) return { synced: 0, pending: store.listPending().length, skipped: true }

  const pending = store.listPending().slice(0, TRACE_SYNC_BATCH)
  if (!pending.length) return { synced: 0, pending: 0 }

  const delivered = []
  for (const session of pending) {
    try {
      const { error } = await client
        .from(TRACE_TABLE)
        .upsert(traceToRow(session, userId), { onConflict: 'user_id,call_id' })
      if (!error) delivered.push(session.callId)
    } catch {
      // Network/transport failure: leave this session pending for the next flush.
    }
  }

  if (delivered.length) store.markSynced(delivered)
  return { synced: delivered.length, pending: store.listPending().length }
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
  const flush = () => flushCallTraces(store, { client, userId: getUserId?.() }).catch(() => {})
  const timer = globalThis.setInterval(flush, intervalMs)

  const onWake = () => flush()
  const onVisibility = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') flush()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onWake)
    window.addEventListener('focus', onWake)
    document.addEventListener?.('visibilitychange', onVisibility)
  }

  // Drain anything left over from a previous session as soon as we boot.
  flush()

  return () => {
    globalThis.clearInterval(timer)
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onWake)
      window.removeEventListener('focus', onWake)
      document.removeEventListener?.('visibilitychange', onVisibility)
    }
  }
}
