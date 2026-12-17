export const ACTIVE_CALL_SESSION_KEY = 'nexus-active-call-session-v1'

export function readActiveCallSession(storage = globalThis.sessionStorage) {
  try {
    const raw = storage?.getItem(ACTIVE_CALL_SESSION_KEY)
    if (!raw) return null
    const session = JSON.parse(raw)
    if (!session?.callId || !session?.ownerId || !session?.peerId) return null
    return session
  } catch {
    return null
  }
}

export function writeActiveCallSession(call, ownerId, storage = globalThis.sessionStorage) {
  try {
    if (!call?.id || !ownerId || call.state === 'ended') {
      storage?.removeItem(ACTIVE_CALL_SESSION_KEY)
      return false
    }
    storage?.setItem(ACTIVE_CALL_SESSION_KEY, JSON.stringify({
      callId: call.id,
      ownerId: String(ownerId),
      chatId: String(call.chatId || ''),
      direction: call.direction,
      peerId: String(call.peerId || ''),
      peerName: call.peerName || 'Contact',
      peerAvatar: call.peerAvatar || null,
      kind: call.kind,
      state: call.state,
      muted: Boolean(call.muted),
      speakerphone: call.speakerphone === true,
      localVideo: Boolean(call.localVideo),
      remoteVideo: Boolean(call.remoteVideo),
      startedAt: call.startedAt || null,
      rang: Boolean(call.rang),
    }))
    return true
  } catch {
    return false
  }
}

export function clearActiveCallSession(storage = globalThis.sessionStorage) {
  try {
    storage?.removeItem(ACTIVE_CALL_SESSION_KEY)
  } catch {
    // Session persistence is best-effort and must never affect call teardown.
  }
}
