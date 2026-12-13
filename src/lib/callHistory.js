// Persistent call-history records.
//
// A finished call writes one `type: 'call'` row into the conversation so both
// participants get a durable entry — "Missed voice call", "Incoming video call",
// "Call declined", … — with a call-back control. The row body is plain JSON (no
// E2EE: the schema exempts `call`, and the payload is metadata only), and the row
// id is the callId, so the two peers recording the same call collapse to one row.
//
// Kept dependency-free (only the signalling vocabulary) so the browser bundle and
// the Node test runner can both load it.

import { CALL_KINDS, normalizeCallKind } from './callSignaling.js'

export const CALL_MESSAGE_TYPE = 'call'

// The terminal states a call history row can carry. `missed` is the canonical
// no-answer outcome written by both peers, so a missed call dedupes cleanly.
export const CALL_OUTCOMES = Object.freeze({
  COMPLETED: 'completed',
  MISSED: 'missed',
  DECLINED: 'declined',
  BUSY: 'busy',
  UNREACHABLE: 'unreachable',
  CANCELLED: 'cancelled',
})

const VALID_OUTCOMES = new Set(Object.values(CALL_OUTCOMES))

// Maps a call-trace outcome (callTrace.outcomeFromError) onto the history
// vocabulary. `connected` distinguishes a completed call from one that was lost
// or cancelled before any media flowed.
export function historyOutcomeFromTrace(traceOutcome, { connected = false } = {}) {
  switch (String(traceOutcome || '')) {
    case 'declined':
      return CALL_OUTCOMES.DECLINED
    case 'busy':
      return CALL_OUTCOMES.BUSY
    case 'unreachable':
      return CALL_OUTCOMES.UNREACHABLE
    case 'no_answer':
    case 'missed':
      return CALL_OUTCOMES.MISSED
    case 'connection_lost':
    case 'failed':
      return connected ? CALL_OUTCOMES.COMPLETED : CALL_OUTCOMES.CANCELLED
    case 'completed':
    default:
      return connected ? CALL_OUTCOMES.COMPLETED : CALL_OUTCOMES.CANCELLED
  }
}

export function encodeCallHistory(record = {}) {
  const duration = Number.isFinite(record.duration) && record.duration > 0 ? Math.round(record.duration) : 0
  return JSON.stringify({
    v: 1,
    callId: String(record.callId || ''),
    kind: normalizeCallKind(record.kind),
    outcome: VALID_OUTCOMES.has(record.outcome) ? record.outcome : CALL_OUTCOMES.COMPLETED,
    duration,
    callerId: String(record.callerId || ''),
    startedAt: record.startedAt ? String(record.startedAt) : null,
    endedAt: record.endedAt ? String(record.endedAt) : null,
  })
}

// Returns the decoded record, or null when the body is not a v1 call-history
// payload (a legacy/plain message, or a malformed row).
export function decodeCallHistory(content) {
  if (typeof content !== 'string' || !content) return null
  let value
  try {
    value = JSON.parse(content)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (value.v !== 1 || !VALID_OUTCOMES.has(value.outcome)) return null
  return {
    callId: String(value.callId || ''),
    kind: normalizeCallKind(value.kind),
    outcome: value.outcome,
    duration: Number.isFinite(value.duration) && value.duration > 0 ? Math.round(value.duration) : 0,
    callerId: String(value.callerId || ''),
    startedAt: value.startedAt || null,
    endedAt: value.endedAt || null,
  }
}

// m:ss (or h:mm:ss) for a call duration in seconds.
export function formatCallDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const secs = total % 60
  const mins = Math.floor(total / 60)
  const hours = Math.floor(mins / 60)
  if (hours > 0) return `${hours}:${String(mins % 60).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  return `${mins}:${String(secs).padStart(2, '0')}`
}

// Human description from the viewer's side. `missed` flags the entries that read
// as a missed call (red treatment). `isOutgoing` is derived from the stored
// caller id, not from who happened to record the row, so both peers agree.
export function describeCallHistory(record, viewerId) {
  if (!record) return null
  const isVideo = record.kind === CALL_KINDS.VIDEO
  const kindLabel = isVideo ? 'video' : 'voice'
  const isOutgoing = viewerId != null && String(viewerId) === record.callerId
  let label
  let missed = false
  switch (record.outcome) {
    case CALL_OUTCOMES.MISSED:
      if (isOutgoing) {
        label = 'No answer'
      } else {
        label = `Missed ${kindLabel} call`
        missed = true
      }
      break
    case CALL_OUTCOMES.DECLINED:
      label = isOutgoing ? 'Call declined' : `You declined ${kindLabel} call`
      break
    case CALL_OUTCOMES.BUSY:
      if (isOutgoing) {
        label = 'Contact was busy'
      } else {
        label = `Missed ${kindLabel} call`
        missed = true
      }
      break
    case CALL_OUTCOMES.UNREACHABLE:
      if (isOutgoing) {
        label = `${isVideo ? 'Video' : 'Voice'} call — not delivered`
      } else {
        label = `Missed ${kindLabel} call`
        missed = true
      }
      break
    case CALL_OUTCOMES.CANCELLED:
      if (isOutgoing) {
        label = `Cancelled ${kindLabel} call`
      } else {
        label = `Missed ${kindLabel} call`
        missed = true
      }
      break
    case CALL_OUTCOMES.COMPLETED:
    default:
      label = isOutgoing ? `Outgoing ${kindLabel} call` : `Incoming ${kindLabel} call`
      break
  }
  return {
    label,
    missed,
    isOutgoing,
    isVideo,
    kind: record.kind,
    outcome: record.outcome,
    duration: record.duration,
    callId: record.callId,
    callerId: record.callerId,
  }
}

// One-line label for the contact-list preview. `viewerId` is optional: with no
// viewer (a notification, a summary with no session) the incoming wording is
// used, which is correct for every row that actually reaches the other person.
export function callHistorySnippet(content, viewerId) {
  const described = describeCallHistory(decodeCallHistory(content), viewerId)
  if (!described) return 'Call'
  if (described.outcome === CALL_OUTCOMES.COMPLETED && described.duration > 0) {
    return `${described.label} · ${formatCallDuration(described.duration)}`
  }
  return described.label
}
