// End-to-end call tracing (schema v1).
//
// One document per call session, held in a durable localStorage ring buffer so a
// call's full event timeline survives the tab being closed, the WebView being
// backgrounded, or the process being killed. Every lifecycle transition,
// interruption, error and termination is appended in order with a contiguous
// sequence number; a periodic outbox (callTraceSync.js) upserts the documents to
// public.call_traces and they are only then marked synced. Nothing here touches
// Supabase, the network or React, so it is unit-testable in isolation.
//
// Privacy: this path never records media, SDP or the raw peer/chat ids — peer
// and chat identifiers are stored as one-way `refHash` references, and the owner
// id is attached server-side from the authenticated session when syncing.

export const TRACE_SCHEMA_VERSION = 1
export const TRACE_STORAGE_KEY = 'nexus-call-traces-v1'
// Bounded buffer: enough sessions to cover a long offline stretch without
// letting localStorage grow without limit.
export const TRACE_LIMIT = 100

// The canonical event vocabulary. Callers pass these so the producer and the
// consumer agree on spelling without a shared enum living in two places.
export const CALL_TRACE = Object.freeze({
  INITIATED: 'initiated',
  RECEIVED: 'received',
  ACCEPTED: 'accepted',
  READY: 'ready',
  OFFER_SENT: 'offer_sent',
  OFFER_RECEIVED: 'offer_received',
  ANSWER_SENT: 'answer_sent',
  ANSWER_RECEIVED: 'answer_received',
  ICE_RESTART: 'ice_restart',
  CONNECTED: 'connected',
  INTERRUPTED: 'interrupted',
  REMOTE_AUDIO: 'remote_audio',
  REMOTE_VIDEO: 'remote_video',
  LOCAL_TRACK_ENDED: 'local_track_ended',
  MUTE: 'mute',
  CAMERA: 'camera',
  CAMERA_SWITCHED: 'camera_switched',
  VIDEO_STARTED: 'video_started',
  SPEAKER: 'speaker',
  ENGINE_FAILURE: 'engine_failure',
  QUALITY: 'quality',
  QUALITY_ADAPTED: 'quality_adapted',
  TRANSFERRED_IN: 'transferred_in',
  TRANSFERRED_OUT: 'transferred_out',
  ENDED: 'ended',
})

// Deterministic, non-cryptographic 64-bit hash (cyrb53) as 16 hex chars. Used to
// reference a peer or chat in a trace without storing the raw identifier. It is a
// correlation aid, not a security boundary.
export function refHash(value) {
  const str = String(value ?? '')
  if (!str) return null
  let h1 = 0xdeadbeef ^ str.length
  let h2 = 0x41c6ce57 ^ str.length
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const out = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return out.toString(16).padStart(16, '0').slice(0, 16)
}

// 'android' | 'ios' on the native shells, 'web' everywhere else.
export function detectPlatform() {
  const platform = globalThis.Capacitor?.getPlatform?.()
  return platform === 'android' || platform === 'ios' ? platform : 'web'
}

// Maps the provider's user-facing ending text to a stable outcome, so the trace
// records a machine-readable result even though the UI copy can be reworded.
export function outcomeFromError(text) {
  const value = String(text || '').trim().toLowerCase()
  if (!value) return 'completed'
  if (value.includes('no answer')) return 'no_answer'
  if (value.includes('declined')) return 'declined'
  if (value.includes('already on a call') || value.includes('busy')) return 'busy'
  if (value.includes('missed')) return 'missed'
  if (value.includes('could not be reached')) return 'unreachable'
  if (value.includes('connection was lost')) return 'connection_lost'
  if (value.includes('could not be answered') || value.includes('could not be established')) return 'failed'
  return 'failed'
}

// Keeps only JSON-safe scalars (and one level of nested plain objects) so a
// stray value can never bloat a trace row or smuggle a non-serializable object.
function cleanData(data, depth = 0) {
  if (!data || typeof data !== 'object' || depth > 2) return {}
  const out = {}
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol') continue
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      // Non-finite numbers (NaN/Infinity) cannot survive JSON, so null them.
      out[key] = typeof value === 'number' && !Number.isFinite(value) ? null : value
    } else if (Array.isArray(value)) {
      out[key] = value.filter((item) => item === null || ['string', 'number', 'boolean'].includes(typeof item))
    } else if (typeof value === 'object') {
      out[key] = cleanData(value, depth + 1)
    }
  }
  return out
}

function defaultStorage() {
  try {
    return globalThis.localStorage || null
  } catch {
    return null
  }
}

function readAll(storage) {
  if (!storage?.getItem) return []
  try {
    const raw = storage.getItem(TRACE_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed.filter((session) => session && typeof session.callId === 'string' && Array.isArray(session.events))
  } catch {
    return []
  }
}

/**
 * Durable, dependency-injected trace buffer. All time and storage access is
 * injected so the store can be driven deterministically in tests.
 *
 * @param {{ storage?: Storage | null, now?: () => number, limit?: number }} [options]
 */
export function createCallTraceStore({ storage = defaultStorage(), now = () => Date.now(), limit = TRACE_LIMIT } = {}) {
  let sessions = readAll(storage)
  const index = new Map(sessions.map((session) => [session.callId, session]))

  function write() {
    if (sessions.length > limit) {
      // Drop the oldest already-synced sessions first; only fall back to
      // dropping the oldest overall when that is still not enough, so a long
      // offline stretch never silently discards a call that has not reached the
      // server yet.
      let overflow = sessions.length - limit
      const keep = []
      for (const session of sessions) {
        if (overflow > 0 && session.synced) {
          overflow -= 1
          continue
        }
        keep.push(session)
      }
      while (keep.length > limit) keep.shift()
      sessions = keep
      index.clear()
      for (const session of sessions) index.set(session.callId, session)
    }
    if (!storage?.setItem) return
    try {
      storage.setItem(TRACE_STORAGE_KEY, JSON.stringify(sessions))
    } catch {
      // Quota exceeded: keep the in-memory copy so the live call still traces.
    }
  }

  return {
    /** Creates a session if absent and returns it. Idempotent per callId. */
    startSession(meta = {}) {
      const callId = String(meta.callId || '')
      if (!callId) return null
      const existing = index.get(callId)
      if (existing) return existing
      const session = {
        schemaVersion: TRACE_SCHEMA_VERSION,
        callId,
        direction: meta.direction === 'incoming' ? 'incoming' : 'outgoing',
        kind: meta.kind === 'video' ? 'video' : 'voice',
        peerRef: meta.peerRef || null,
        chatIdRef: meta.chatIdRef || null,
        engine: meta.engine || null,
        platform: meta.platform || detectPlatform(),
        startedAt: meta.at ?? now(),
        endedAt: null,
        durationMs: null,
        outcome: null,
        eventCount: 0,
        events: [],
        synced: false,
      }
      sessions.push(session)
      index.set(callId, session)
      write()
      return session
    },

    /** Appends one event with the next contiguous seq. Returns the event. */
    record(callId, type, data = {}) {
      const session = index.get(String(callId || ''))
      if (!session) return null
      const event = { seq: session.events.length, at: now(), type: String(type || 'event'), ...cleanData(data) }
      session.events.push(event)
      session.eventCount = session.events.length
      session.synced = false
      write()
      return event
    },

    /** Updates mutable call metadata (engine finalised, kind upgraded). */
    setMeta(callId, patch = {}) {
      const session = index.get(String(callId || ''))
      if (!session) return null
      if (patch.kind === 'video' || patch.kind === 'voice') session.kind = patch.kind
      if (typeof patch.engine === 'string') session.engine = patch.engine
      if (typeof patch.platform === 'string') session.platform = patch.platform
      if (patch.outcome === null || typeof patch.outcome === 'string') session.outcome = patch.outcome
      session.synced = false
      write()
      return session
    },

    /** Seals the session: records the ending event, outcome and duration. */
    endSession(callId, { outcome, at } = {}) {
      const session = index.get(String(callId || ''))
      if (!session) return null
      const endedAt = at ?? now()
      session.endedAt = endedAt
      session.durationMs = Math.max(0, endedAt - session.startedAt)
      session.outcome = outcome || 'completed'
      const event = { seq: session.events.length, at: endedAt, type: CALL_TRACE.ENDED, outcome: session.outcome, durationMs: session.durationMs }
      session.events.push(event)
      session.eventCount = session.events.length
      session.synced = false
      write()
      return session
    },

    getSession(callId) {
      return index.get(String(callId || '')) || null
    },

    /** Sessions that still need uploading, oldest first. */
    listPending() {
      return sessions.filter((session) => !session.synced)
    },

    all() {
      return sessions.slice()
    },

    markSynced(callIds) {
      const ids = new Set((callIds || []).map((id) => String(id)))
      for (const session of sessions) {
        if (ids.has(session.callId)) session.synced = true
      }
      write()
    },

    size() {
      return sessions.length
    },

    clear() {
      sessions = []
      index.clear()
      write()
    },
  }
}

/** Maps a session document to the public.call_traces row shape. */
export function traceToRow(session, userId) {
  return {
    user_id: userId,
    call_id: session.callId,
    schema_version: session.schemaVersion ?? TRACE_SCHEMA_VERSION,
    direction: session.direction,
    kind: session.kind,
    peer_ref: session.peerRef ?? null,
    chat_id_ref: session.chatIdRef ?? null,
    engine: session.engine ?? null,
    platform: session.platform ?? null,
    outcome: session.outcome ?? null,
    started_at: session.startedAt ? new Date(session.startedAt).toISOString() : null,
    ended_at: session.endedAt ? new Date(session.endedAt).toISOString() : null,
    duration_ms: session.durationMs ?? null,
    event_count: Array.isArray(session.events) ? session.events.length : 0,
    events: Array.isArray(session.events) ? session.events : [],
  }
}
