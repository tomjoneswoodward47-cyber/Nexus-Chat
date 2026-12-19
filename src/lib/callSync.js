import { createCallToneController } from './callTones.js'
import { startCallVibration, stopCallVibration } from './callHaptics.js'

const TERMINAL_STATUSES = new Set(['ACCEPTED', 'DECLINED', 'CANCELED', 'MISSED', 'ENDED'])

export function createCallSync({ toneController, BroadcastChannelImpl, onDismiss } = {}) {
  const tones = toneController || createCallToneController()
  let activeAlertCallId = null
  let expiresTimer = null
  const lastAppliedSeqByCallId = new Map()
  let channel = null
  const Channel = BroadcastChannelImpl || globalThis.BroadcastChannel

  if (typeof Channel === 'function') {
    try {
      channel = new Channel('nexus-call-sync')
      channel.onmessage = (event) => {
        const payload = event?.data
        if (!payload?.callId) return
        if (payload.type === 'CALL_STATE') handleCallState(payload)
      }
    } catch {
      channel = null
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener?.('storage', (event) => {
      if (event?.key !== 'nexus-call-sync') return
      try { handleCallState(JSON.parse(event.newValue || '{}')) } catch { /* ignore malformed */ }
    })
  }

  function broadcast(payload) {
    try { channel?.postMessage(payload) } catch { /* BroadcastChannel unavailable */ }
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('nexus-call-sync', JSON.stringify(payload))
      }
    } catch { /* storage fallback unavailable */ }
  }

  function isStale(callId, seq) {
    const numericSeq = Number(seq || 0)
    const previous = lastAppliedSeqByCallId.get(callId) ?? 0
    return numericSeq > 0 && numericSeq <= previous
  }

  function stopAlert(callId, reason = 'stopped') {
    if (callId && activeAlertCallId && activeAlertCallId !== callId) return
    const stoppedId = callId || activeAlertCallId
    tones.stopAll()
    stopCallVibration()
    if (expiresTimer) clearTimeout(expiresTimer)
    expiresTimer = null
    activeAlertCallId = null
    if (stoppedId) onDismiss?.(stoppedId, reason)
  }

  function startAlert(callId, { surface = 'web', mode = 'normal', seq = 1, expiresAt } = {}) {
    if (!callId) return false
    if (activeAlertCallId === callId) return false
    if (activeAlertCallId) stopAlert(activeAlertCallId, 'replaced')
    activeAlertCallId = callId
    if (mode === 'normal') tones.startRinger(callId)
    else if (mode === 'vibrate') {
      tones.stopRinger()
      startCallVibration()
    } else {
      tones.stopRinger()
    }
    if (expiresAt) {
      const expiresMs = typeof expiresAt === 'number'
        ? expiresAt
        : (String(expiresAt).match(/^\d+$/) ? Number(expiresAt) : new Date(expiresAt).getTime())
      const delay = Math.max(0, expiresMs - Date.now())
      expiresTimer = setTimeout(() => stopAlert(callId, 'expired'), delay)
    }
    broadcast({ type: 'CALL_STATE', callId, status: 'RINGING', seq, surface })
    return true
  }

  function handleIncomingCallEvent(event) {
    const callId = String(event?.callId || '')
    if (!callId) return false
    const seq = Number(event?.seq || 1)
    if (isStale(callId, seq)) return false
    lastAppliedSeqByCallId.set(callId, seq)
    if (TERMINAL_STATUSES.has(String(event?.status || '').toUpperCase())) {
      stopAlert(callId, String(event?.status || 'terminated').toLowerCase())
      broadcast({ type: 'CALL_STATE', ...event, callId })
      return false
    }
    return startAlert(callId, {
      surface: event?.surface || 'web',
      mode: event?.mode || 'normal',
      seq,
      expiresAt: event?.expiresAt,
    })
  }

  function handleCallState(event) {
    const callId = String(event?.callId || '')
    if (!callId) return
    const seq = Number(event?.seq || 0)
    if (isStale(callId, seq)) return
    if (seq > 0) lastAppliedSeqByCallId.set(callId, seq)
    const status = String(event?.status || '').toUpperCase()
    if (TERMINAL_STATUSES.has(status) || event.type === 'CALL_STATE' && status) {
      if (status !== 'RINGING') stopAlert(callId, status.toLowerCase())
    }
  }

  async function acceptCall(callId, transition) {
    try {
      const result = await transition?.()
      if (result?.conflict) {
        stopAlert(callId, 'terminated_during_accept')
        broadcast({ type: 'CALL_STATE', callId, status: 'ACCEPTED', seq: result?.seq || 0 })
        return false
      }
      stopAlert(callId, 'accepted')
      broadcast({ type: 'CALL_STATE', callId, status: 'ACCEPTED', seq: result?.seq || 0 })
      return true
    } catch (error) {
      if (error?.code === 'ALREADY_TERMINATED' || error?.conflict) {
        stopAlert(callId, 'terminated_during_accept')
        return false
      }
      throw error
    }
  }

  async function declineCall(callId, transition) {
    try {
      await transition?.()
    } finally {
      stopAlert(callId, 'declined')
      broadcast({ type: 'CALL_STATE', callId, status: 'DECLINED', seq: Number(eventSeq(callId)) + 1 })
    }
  }

  function eventSeq(callId) {
    return lastAppliedSeqByCallId.get(callId) ?? 0
  }

  function dispose() {
    stopAlert(activeAlertCallId, 'disposed')
    try { channel?.close?.() } catch { /* already closed */ }
  }

  return {
    handleIncomingCallEvent,
    handleCallState,
    startAlert,
    stopAlert,
    acceptCall,
    declineCall,
    dispose,
    get activeAlertCallId() { return activeAlertCallId },
  }
}

const defaultCallSync = createCallSync()
export default defaultCallSync
