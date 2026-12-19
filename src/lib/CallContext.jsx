import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './authContextState'
import {
  CALL_EVENTS,
  CALL_KINDS,
  buildMediaPayload,
  buildRingPayload,
  callChannelName,
  createCallId,
  inboxChannelName,
  matchesCall,
  normalizeCallKind,
} from './callSignaling'
import { DEFAULT_QUALITY, describeMediaError, selectQuality } from './callMedia'
import {
  CALL_ENGINES,
  engineSucceeded,
  isWebRtcSupported,
  nextEngineAfterFailure,
  pickEngine,
} from './callEngine'
import { createNativeTransport, createWebRtcTransport } from './callTransport'
import { describeDeviceProfile, getDeviceProfile } from '../platform/deviceProfile.ts'
import { isNativeCallAvailable, nativeCallBridge } from './nativeCallBridge'
import {
  applyCallAudioRoute,
  describeCallAudioRoute,
  isCallAudioRouteAvailable,
  readCallSpeakerPreference,
  resetCallAudioRoute,
  writeCallSpeakerPreference,
} from './callAudioRoute'
import { CallContext } from './callContextState'
import { CALL_TRACE, createCallTraceStore, detectPlatform, outcomeFromError, refHash } from './callTrace'
import { startCallTraceSync } from './callTraceSync'
import { CALL_OUTCOMES, historyOutcomeFromTrace } from './callHistory'
import { sendCallHistoryMessage } from './persistence'
import { dispatchCallNotification, startCallPush } from './callPush'
import { isRealtimeClientConfigured, startRealtimeInbox } from './realtimeClient'
import { isBackendSignalingConfigured, startBackendSignaling } from './backendSignaling'
import { applyTurnCredentials } from './callIce'
import {
  clearActiveCallSession,
  readActiveCallSession,
  writeActiveCallSession,
} from './callSessionPersistence'
import { createCallToneController } from './callTones'
import { createCallToneState, reduceCallToneState } from './callToneState'
import callSync from './callSync'

// One durable trace buffer for the whole app session. Kept at module scope so a
// call's timeline survives re-renders and the background outbox can drain it
// regardless of which component is mounted. Every helper below is best-effort:
// tracing diagnostics must never be able to break a call.
const callTraceStore = createCallTraceStore()

function traceStart(meta) {
  try { return callTraceStore.startSession(meta) } catch { return null }
}
function traceEvent(callId, type, data) {
  if (!callId) return
  try { callTraceStore.record(callId, type, data) } catch { /* tracing is best-effort */ }
}
function traceMeta(callId, patch) {
  if (!callId) return
  try { callTraceStore.setMeta(callId, patch) } catch { /* tracing is best-effort */ }
}
// Seals a session exactly once; a second end (e.g. a reconnect give-up racing a
// remote hangup) must not append a duplicate ENDED event.
function traceEnd(callId, options) {
  if (!callId) return
  try {
    const session = callTraceStore.getSession(callId)
    if (session && !session.endedAt) callTraceStore.endSession(callId, options)
  } catch { /* tracing is best-effort */ }
}

const CALL_HISTORY_RETRY_DELAY_MS = 3000

async function persistCallHistory(chatId, payload, userId) {
  try {
    await sendCallHistoryMessage(chatId, userId, payload)
  } catch (error) {
    console.error('Could not persist call history.', error)
    traceEvent(payload.callId, 'history_persist_failed', {
      chatIdRef: refHash(chatId),
      outcome: payload.outcome,
      error: error?.message || String(error),
      retry: 1,
    })
    await new Promise((resolve) => globalThis.setTimeout(resolve, CALL_HISTORY_RETRY_DELAY_MS))
    try {
      await sendCallHistoryMessage(chatId, userId, payload)
    } catch (retryError) {
      console.error('Call history persistence retry exhausted.', retryError)
      traceEvent(payload.callId, 'history_persist_failed', {
        chatIdRef: refHash(chatId),
        outcome: payload.outcome,
        error: retryError?.message || String(retryError),
        retry: 2,
      })
    }
  }
}

const RING_TIMEOUT_MS = 45000
const ENDED_DISMISS_MS = 2500
const SUBSCRIBE_TIMEOUT_MS = 8000
const SEND_LINGER_MS = 1500
// The default Supabase inbox ring is fire-and-forget (no delivery receipt), so
// a send that cannot subscribe is retried a few times before the caller is told
// the contact is unreachable.
const RING_DELIVERY_ATTEMPTS = 3
const RING_RETRY_DELAY_MS = 900
const AUDIO_ELEMENT_ID = 'nexus-remote-audio'
// How often the video quality ladder is re-evaluated from RTCP stats.
const QUALITY_INTERVAL_MS = 5000
// A brief drop is normal on mobile; only escalate once it persists.
const RECONNECT_GRACE_MS = 6000
const RECONNECT_GIVE_UP_MS = 15000

const ENGINE_PREFERENCE = import.meta.env?.VITE_CALL_ENGINE || ''


// Turns a failed capture into the specific guidance the user needs: allow
// access, connect a camera, or close the app that is holding it. The wording
// lives in callMedia so the transport, the provider and the tests agree.
function deniedMessage(error, kind) {
  return describeMediaError(error, kind)
}

function delay(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

// A `false` from the Supabase per-call channel means the message was never
// sent. The stateful signalling backend instead queues a `false` send and
// flushes it on (re)connect, so a `false` there is not a failure and must not
// tear a call down. This keeps the two transports' error handling distinct.
function callSendFailed(result, usingBackend) {
  return result === false && !usingBackend
}

function subscribeChannel(channel) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (status) => {
      if (settled) return
      settled = true
      resolve(status)
    }
    try {
      channel.subscribe((status) => {
        if (['SUBSCRIBED', 'CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) finish(status)
      })
    } catch {
      finish('CHANNEL_ERROR')
    }
    if (typeof window !== 'undefined') window.setTimeout(() => finish('TIMED_OUT'), SUBSCRIBE_TIMEOUT_MS)
  })
}

// A short-lived channel pointed at one user's inbox. Realtime broadcast is not
// replayed, so the channel must be fully subscribed before the message is sent
// and kept alive briefly afterwards for it to flush. This is the default
// transport; the self-hosted signalling server supersedes it when configured.
async function sendInboxViaSupabase(peerId, event, payload) {
  const name = inboxChannelName(peerId)
  if (!supabase || !name || typeof window === 'undefined') return false
  const channel = supabase.channel(name, { config: { broadcast: { self: false } } })
  const status = await subscribeChannel(channel)
  let delivered = false
  if (status === 'SUBSCRIBED') {
    try {
      await channel.send({ type: 'broadcast', event, payload })
      delivered = true
    } catch {
      delivered = false
    }
  }
  window.setTimeout(() => {
    try { supabase.removeChannel(channel) } catch { /* channel already gone */ }
  }, SEND_LINGER_MS)
  return delivered
}

// iOS only unlocks media playback from inside a user gesture; a no-op play on
// the (still empty) audio element unlocks it for the remote stream arriving later.
function primeAudio() {
  const audio = document.getElementById(AUDIO_ELEMENT_ID)
  audio?.play?.().catch(() => {})
}

/**
 * App-wide voice and video calling.
 *
 * Signalling rides on Supabase Realtime broadcast channels (no third-party
 * service and no per-minute cap): a per-user inbox carries call control so the
 * app can ring anywhere, and a per-call channel carries the WebRTC handshake and
 * media-state updates. Media flows peer-to-peer, relayed through TURN when one is
 * configured, and is handled by either the in-app WebRTC stack or the native
 * Kotlin Capacitor plugin — CallContext only sees the transport interface.
 *
 * A video call is a voice call plus a video track: enabling video mid-call
 * renegotiates the live peer connection instead of replacing it, so the audio
 * session and the call timer are never interrupted.
 */
export function CallProvider({ children }) {
  const { user } = useAuth()
  const userId = user?.id ? String(user.id) : null
  const displayName = user?.fullName || user?.firstName || user?.email || null

  const [call, setCall] = useState(null)
  const [localStream, setLocalStream] = useState(null)
  const [remoteStream, setRemoteStream] = useState(null)

  const callRef = useRef(null)
  const userIdRef = useRef(userId)
  const transportRef = useRef(null)
  const callChannelRef = useRef(null)
  const pendingIceRef = useRef([])
  const remoteSetRef = useRef(false)
  const durationTimerRef = useRef(null)
  const ringTimerRef = useRef(null)
  const dismissTimerRef = useRef(null)
  const qualityTimerRef = useRef(null)
  const reconnectTimerRef = useRef(null)
  const giveUpTimerRef = useRef(null)
  const engineFailuresRef = useRef(0)
  // The audio route currently applied to the platform session (true = speaker,
  // false = earpiece, null = none). Used to skip redundant native calls, which
  // would otherwise deactivate/reactivate the audio session and cause dropouts.
  const appliedRouteRef = useRef(null)
  // The active self-hosted signalling client, set once it connects. When null
  // (the default), call control falls back to the Supabase Realtime inbox.
  const backendRef = useRef(null)
  // Native (CallKit / Telecom) call actions. Held in refs because the push
  // listener is registered once, while the handlers it maps to change every
  // render. `pendingNativeActionRef` parks an action that arrives before its
  // call is set up (a cold start launched from the incoming-call notification).
  const nativeActionRef = useRef(null)
  const pendingNativeActionRef = useRef(null)
  const toneControllerRef = useRef(createCallToneController())
  const toneStateRef = useRef(createCallToneState())

  userIdRef.current = userId
  const videoSupported = useMemo(() => isWebRtcSupported() || isNativeCallAvailable(), [])
  const speakerphoneSupported = useMemo(() => isCallAudioRouteAvailable(), [])

  // Drains the durable call-trace buffer to the backend whenever connectivity
  // allows, plus on reconnect/foreground. Runs for the app's whole lifetime so a
  // call recorded while backgrounded or offline still reaches the server once
  // the device comes back, with nothing lost in between.
  useEffect(() => {
    const stop = startCallTraceSync(callTraceStore, { getUserId: () => userIdRef.current })
    return stop
  }, [])

  const setCallState = useCallback((next) => {
    callRef.current = next
    setCall(next)
    if (next) writeActiveCallSession(next, userIdRef.current)
    else clearActiveCallSession()
  }, [])

  const patchCall = useCallback((patch) => {
    const current = callRef.current
    if (!current) return
    callRef.current = { ...current, ...patch }
    setCall(callRef.current)
    writeActiveCallSession(callRef.current, userIdRef.current)
  }, [])

  // Applies the call audio route to the platform session. Redundant calls are
  // skipped: re-configuring the audio session while audio is live deactivates
  // and reactivates it, which causes dropouts and distortion. Pass `force` when
  // the OS session may have been reset underneath us — notably when remote audio
  // first starts flowing, which is when the platform finalises the session.
  const applyAudioRoute = useCallback(async (enabled, { force = false, active = false } = {}) => {
    if (!speakerphoneSupported) return null
    const next = Boolean(enabled)
    if (!force && appliedRouteRef.current === next) return null
    const audioElement = typeof document !== 'undefined' ? document.getElementById(AUDIO_ELEMENT_ID) : null
    const output = await applyCallAudioRoute({ enabled: next, audioElement, active })
    appliedRouteRef.current = next
    patchCall({ audioOutput: output })
    return output
  }, [patchCall, speakerphoneSupported])

  const switchSpeakerphoneRoute = useCallback(async () => {
    const current = callRef.current
    if (!current || current.state === 'ended') return
    const speakerphone = !current.speakerphone
    const audioElement = typeof document !== 'undefined' ? document.getElementById(AUDIO_ELEMENT_ID) : null
    const output = await applyCallAudioRoute({ enabled: speakerphone, audioElement, active: true })
    if (callRef.current?.id !== current.id || callRef.current.state === 'ended') {
      appliedRouteRef.current = null
      await resetCallAudioRoute()
      return
    }
    // Remember the choice so the next call starts on the same route.
    writeCallSpeakerPreference(speakerphone)
    appliedRouteRef.current = speakerphone
    patchCall({ speakerphone, audioOutput: output })
    traceEvent(current.id, CALL_TRACE.SPEAKER, { speakerphone })
  }, [patchCall])

  const clearRemoteMedia = useCallback(() => {
    setRemoteStream(null)
    if (typeof document !== 'undefined') {
      const audio = document.getElementById(AUDIO_ELEMENT_ID)
      if (audio) audio.srcObject = null
    }
  }, [])

  const cleanupMedia = useCallback(() => {
    const current = callRef.current
    if (typeof window !== 'undefined') {
      window.clearTimeout(ringTimerRef.current)
      window.clearTimeout(dismissTimerRef.current)
      window.clearInterval(durationTimerRef.current)
      window.clearInterval(qualityTimerRef.current)
      window.clearTimeout(reconnectTimerRef.current)
      window.clearTimeout(giveUpTimerRef.current)
    }
    ringTimerRef.current = null
    dismissTimerRef.current = null
    durationTimerRef.current = null
    qualityTimerRef.current = null
    reconnectTimerRef.current = null
    giveUpTimerRef.current = null
    toneControllerRef.current.stopAll()
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'hangup' })
    callSync.stopAlert(current?.id, 'cleanup')

    transportRef.current?.close?.()
    transportRef.current = null
    appliedRouteRef.current = null
    resetCallAudioRoute().catch((error) => console.error('Could not restore the call audio route.', error))
    setLocalStream(null)
    clearRemoteMedia()
    pendingIceRef.current = []
    remoteSetRef.current = false

    const channel = callChannelRef.current
    if (channel) {
      try { supabase?.removeChannel(channel) } catch { /* already removed */ }
      callChannelRef.current = null
    }
  }, [clearRemoteMedia])

  // Routes call-control messages to whichever signalling transport is active.
  // When the self-hosted signalling server is configured it owns the inbox
  // (register, presence, call state); otherwise the default Supabase Realtime
  // inbox is used unchanged. Reads the ref at call time so it always sees the
  // transport that is currently connected.
  const sendInbox = useCallback((peerId, event, payload) => {
    const backend = backendRef.current
    if (backend) return backend.sendInbox(peerId, event, payload)
    return sendInboxViaSupabase(peerId, event, payload)
  }, [])

  // Persists a finished call into the conversation as a `type: 'call'` row so
  // both participants keep a durable entry with a call-back control. Skipped for
  // calls that never actually rang (a local media/transport failure before RING),
  // except an unreachable recipient, which is still the caller's own history.
  // Best-effort by design: a history write must never disturb the call lifecycle.
  const recordCallHistory = useCallback((current, outcome) => {
    if (!current) return
    const chatId = String(current.chatId || '')
    if (!chatId) return
    if (!current.rang && outcome !== CALL_OUTCOMES.UNREACHABLE) return
    const callerId = current.direction === 'outgoing' ? userIdRef.current : current.peerId
    const connected = current.startedAt != null
    const duration = connected ? Math.max(0, Math.floor((Date.now() - current.startedAt) / 1000)) : 0
    void persistCallHistory(chatId, {
      callId: current.id,
      kind: current.kind,
      outcome,
      duration,
      callerId,
      startedAt: current.startedAt ? new Date(current.startedAt).toISOString() : null,
      endedAt: new Date().toISOString(),
    }, userIdRef.current)
  }, [])

  // Ends the local call. `notify` tells the other side; remote-initiated endings
  // pass false so two clients cannot bounce a hangup back and forth.
  const endCallInternal = useCallback((patch = {}, notify = true) => {
    const current = callRef.current
    if (!current) return
    if (notify) {
      sendInbox(current.peerId, CALL_EVENTS.HANGUP, { callId: current.id })
      dispatchCallNotification({
        getAccessToken: async () => (await supabase?.auth.getSession())?.data?.session?.access_token,
        userId: current.peerId,
        callId: current.id,
        chatId: current.chatId,
        kind: current.kind,
        fromName: user?.fullName || user?.firstName || user?.email,
        status: patch.error === 'Call declined'
          ? 'DECLINED'
          : current.direction === 'outgoing'
            ? 'CANCELED'
            : 'ENDED',
        seq: (current.seq || 1) + 1,
      }).catch(() => {})
    }
    // Record the ending outcome before the UI state is torn down. The error text
    // is the same one the user sees, mapped to a stable machine-readable result.
    const endingError = patch.error !== undefined ? patch.error : current.error
    const traceOutcome = outcomeFromError(endingError)
    traceEnd(current.id, { outcome: traceOutcome })
    recordCallHistory(current, historyOutcomeFromTrace(traceOutcome, { connected: current.startedAt != null }))
    cleanupMedia()
    setCallState({ ...current, state: 'ended', reconnecting: false, ...patch })
    if (typeof window !== 'undefined') {
      dismissTimerRef.current = window.setTimeout(() => {
        if (callRef.current?.state === 'ended') setCallState(null)
      }, ENDED_DISMISS_MS)
    }
  }, [cleanupMedia, recordCallHistory, sendInbox, setCallState, user])

  const sendCall = useCallback((event, payload) => {
    const backend = backendRef.current
    if (backend) return backend.sendCall(event, payload)
    const channel = callChannelRef.current
    if (!channel?.send) return Promise.resolve(false)
    try {
      return Promise.resolve(channel.send({ type: 'broadcast', event, payload })).then(() => true, () => false)
    } catch {
      return Promise.resolve(false)
    }
  }, [])

  // Video adaptation loop. Only runs for video calls, reads RTCP stats and walks
  // one rung of the ladder at a time so the picture does not oscillate.
  const startQualityLoop = useCallback(() => {
    if (typeof window === 'undefined') return
    window.clearInterval(qualityTimerRef.current)
    qualityTimerRef.current = window.setInterval(async () => {
      const active = callRef.current
      const transport = transportRef.current
      if (!active || active.state !== 'connected' || !transport) return
      if (active.kind !== CALL_KINDS.VIDEO) return
      const metrics = await transport.collectMetrics()
      traceEvent(active.id, CALL_TRACE.QUALITY, { ...metrics, tier: active.quality })
      const next = selectQuality(active.quality, metrics)
      if (next !== active.quality) {
        transport.applyQuality(next)
        patchCall({ quality: next })
        traceEvent(active.id, CALL_TRACE.QUALITY_ADAPTED, { from: active.quality, to: next })
      }
    }, QUALITY_INTERVAL_MS)
  }, [patchCall])

  // Ice restart keeps an established call alive across a network change (Wi-Fi
  // to mobile data, a tunnel, a brief dead zone) instead of dropping it.
  const restartIce = useCallback(async () => {
    const current = callRef.current
    const transport = transportRef.current
    if (!current || !transport || current.state === 'ended') return
    patchCall({ reconnecting: true })
    traceEvent(current.id, CALL_TRACE.ICE_RESTART)
    let offer = null
    try {
      offer = await transport.createOffer({ iceRestart: true })
    } catch {
      endCallInternal({ error: 'The call connection was lost' })
      return
    }
    if (offer) await sendCall(CALL_EVENTS.OFFER, { callId: current.id, sdp: offer, kind: current.kind })
    if (typeof window === 'undefined') return
    window.clearTimeout(giveUpTimerRef.current)
    giveUpTimerRef.current = window.setTimeout(() => {
      const active = callRef.current
      if (active?.id === current.id && active.state === 'connected' && active.reconnecting) {
        endCallInternal({ error: 'The call connection was lost' })
      }
    }, RECONNECT_GIVE_UP_MS)
  }, [endCallInternal, patchCall, sendCall])

  const markConnected = useCallback(() => {
    const current = callRef.current
    if (!current || current.state === 'connected') return
    toneControllerRef.current.stopAll()
    callSync.stopAlert(current?.id, 'connected')
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'active' })
    void applyAudioRoute(current.speakerphone === true, { force: true, active: true })
    if (typeof window !== 'undefined') {
      window.clearTimeout(ringTimerRef.current)
      window.clearInterval(durationTimerRef.current)
    }
    ringTimerRef.current = null
    const startedAt = current.startedAt || Date.now()
    callRef.current = { ...current, state: 'connected', error: '', reconnecting: false, isPlayingEarlyMedia: false, startedAt, duration: 0 }
    setCall(callRef.current)
    traceEvent(current.id, CALL_TRACE.CONNECTED, { engine: callRef.current.engine || null })
    engineFailuresRef.current = engineSucceeded().failures
    startQualityLoop()
    if (typeof window === 'undefined') return
    durationTimerRef.current = window.setInterval(() => {
      const active = callRef.current
      if (!active || active.state !== 'connected') return
      patchCall({ duration: Math.floor((Date.now() - active.startedAt) / 1000) })
    }, 1000)
  }, [applyAudioRoute, patchCall, startQualityLoop])

  const handleConnectionState = useCallback((state) => {
    const current = callRef.current
    if (!current || current.state === 'ended') return
    if (state === 'connected') {
      if (typeof window !== 'undefined') {
        window.clearTimeout(reconnectTimerRef.current)
        window.clearTimeout(giveUpTimerRef.current)
      }
      reconnectTimerRef.current = null
      giveUpTimerRef.current = null
      markConnected()
      return
    }
    if (state === 'disconnected') {
      patchCall({ reconnecting: true })
      traceEvent(current.id, CALL_TRACE.INTERRUPTED, { state })
      if (typeof window === 'undefined') return
      window.clearTimeout(reconnectTimerRef.current)
      reconnectTimerRef.current = window.setTimeout(() => { restartIce() }, RECONNECT_GRACE_MS)
      return
    }
    if (state === 'failed') restartIce()
  }, [markConnected, patchCall, restartIce])

  // Remote audio always goes to the provider-owned <audio> element so it keeps
  // playing while the user navigates; video is handed to the overlay instead.
  const handleRemoteStream = useCallback((stream, trackKind) => {
    if (trackKind === 'video') {
      if (stream) setRemoteStream(stream)
      patchCall({ remoteVideo: true })
      traceEvent(callRef.current?.id, CALL_TRACE.REMOTE_VIDEO, { active: Boolean(stream) })
      return
    }
    if (!stream) return
    const activeCall = callRef.current
    if (activeCall?.direction === 'outgoing' && activeCall.state === 'ringing') {
      toneControllerRef.current.stopRingback()
      toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'early-media-183' })
      patchCall({ isPlayingEarlyMedia: true })
    }
    traceEvent(activeCall?.id, CALL_TRACE.REMOTE_AUDIO)
    // Re-assert the chosen route as remote audio starts: the platform finalises
    // its audio session here and can reset the route applied at call setup.
    if (activeCall && activeCall.state !== 'ended') {
      applyAudioRoute(activeCall.speakerphone === true, { force: true })
        .catch((error) => console.error('Could not apply the selected call audio route.', error))
    }
    if (typeof document !== 'undefined') {
      const audio = document.getElementById(AUDIO_ELEMENT_ID)
      if (audio) {
        // Keep the output at full scale so loudspeaker and earpiece stay level.
        audio.volume = 1
        audio.srcObject = stream
        audio.play?.().catch(() => {})
        if (activeCall?.direction === 'outgoing' && activeCall.state === 'ringing') {
          const audioTracks = typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks() : []
          audioTracks.forEach((track) => {
            const onEnded = () => {
              const stillRinging = callRef.current?.direction === 'outgoing' && callRef.current.state === 'ringing'
              if (!stillRinging) return
              toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'early-media-ended' })
              patchCall({ isPlayingEarlyMedia: false })
              toneControllerRef.current.startRingback()
            }
            if (typeof track.addEventListener === 'function') track.addEventListener('ended', onEnded, { once: true })
          })
        }
      }
    }
    if (stream.getVideoTracks?.().length) setRemoteStream(stream)
  }, [applyAudioRoute, patchCall])

  // A local camera track can end mid-call without the call itself dropping: the
  // camera is unplugged, reclaimed by the OS, or its permission is revoked. The
  // transport reports the `ended` track, so the preview is turned off with an
  // explanation instead of freezing on a picture that is no longer being sent.
  const handleLocalEnded = useCallback((trackKind) => {
    const current = callRef.current
    if (!current || current.state === 'ended' || trackKind !== 'video') return
    patchCall({ localVideo: false, error: 'Your camera stopped working. Video has been turned off.' })
    traceEvent(current.id, CALL_TRACE.LOCAL_TRACK_ENDED, { trackKind })
  }, [patchCall])

  // Picks the engine (in-app WebRTC, or the native plugin when the in-app stack
  // is unsupported or has failed twice) and builds the transport. Reused for the
  // whole call so an upgrade never replaces the session.
  const ensureTransport = useCallback(async (callId, kind) => {
    if (transportRef.current) return transportRef.current
    const nativeAvailable = isNativeCallAvailable()
    const engine = pickEngine({
      preference: ENGINE_PREFERENCE,
      nativeAvailable,
      failures: engineFailuresRef.current,
    })
    const events = {
      candidate: (candidate) => { sendCall(CALL_EVENTS.ICE, { callId, candidate }) },
      stream: (stream, trackKind) => handleRemoteStream(stream, trackKind),
      state: (state) => handleConnectionState(state),
      local: (stream) => setLocalStream(stream),
      localended: (trackKind) => handleLocalEnded(trackKind),
    }
    const transport = engine === CALL_ENGINES.NATIVE && nativeAvailable
      ? createNativeTransport({ bridge: nativeCallBridge(), kind, events })
      : createWebRtcTransport({ kind, tier: DEFAULT_QUALITY, deviceProfile: getDeviceProfile(), events })
    transportRef.current = transport
    await transport.start()
    const activeCall = callRef.current
    // Re-assert the route once the transport is live (the microphone is now
    // capturing). applyAudioRoute skips this when the route is already correct,
    // so the audio session is not needlessly reconfigured.
    if (activeCall?.id === callId && activeCall.state !== 'ended') {
      try {
        await applyAudioRoute(activeCall.speakerphone === true)
      } catch (error) {
        console.error('Could not apply the selected call audio route.', error)
      }
    }
    patchCall({ engine: transport.engine })
    traceMeta(callId, { engine: transport.engine, device: describeDeviceProfile(getDeviceProfile()) })
    return transport
  }, [applyAudioRoute, handleConnectionState, handleLocalEnded, handleRemoteStream, patchCall, sendCall])

  const noteTransportFailure = useCallback(() => {
    const next = nextEngineAfterFailure({
      engine: transportRef.current?.engine || CALL_ENGINES.WEBRTC,
      failures: engineFailuresRef.current,
      nativeAvailable: isNativeCallAvailable(),
    })
    engineFailuresRef.current = next.failures
    traceEvent(callRef.current?.id, CALL_TRACE.ENGINE_FAILURE, {
      engine: transportRef.current?.engine || CALL_ENGINES.WEBRTC,
      failures: next.failures,
    })
    return next
  }, [])

  const flushIce = useCallback(async () => {
    const transport = transportRef.current
    if (!transport || !remoteSetRef.current) return
    const queued = pendingIceRef.current
    pendingIceRef.current = []
    for (const candidate of queued) {
      try { await transport.addIceCandidate(candidate) } catch { /* stale candidate */ }
    }
  }, [])

  // Callee side of the handshake. Also handles the caller's mid-call video
  // upgrade, which arrives as a fresh offer on the same peer connection.
  const handleOffer = useCallback(async (payload) => {
    const current = callRef.current
    if (!current || !matchesCall(payload, current)) return
    const remoteKind = normalizeCallKind(payload.kind || current.kind)
    traceEvent(current.id, CALL_TRACE.OFFER_RECEIVED, { kind: remoteKind })
    try {
      const transport = await ensureTransport(current.id, remoteKind)
      if (remoteKind === CALL_KINDS.VIDEO && transport.getKind() !== CALL_KINDS.VIDEO) {
        await transport.ensureVideoTrack()
        setLocalStream(transport.getLocalStream())
        patchCall({ kind: CALL_KINDS.VIDEO, localVideo: true })
        traceMeta(current.id, { kind: CALL_KINDS.VIDEO })
        traceEvent(current.id, CALL_TRACE.VIDEO_STARTED, { reason: 'remote_offer' })
      }
      const answer = await transport.handleRemoteOffer(payload.sdp)
      remoteSetRef.current = true
      await flushIce()
      const sent = await sendCall(CALL_EVENTS.ANSWER, { callId: current.id, sdp: answer, kind: transport.getKind() })
      // A lost answer means the caller never leaves "connecting"; fail loudly.
      if (callSendFailed(sent, Boolean(backendRef.current))) throw new Error('answer not delivered')
      traceEvent(current.id, CALL_TRACE.ANSWER_SENT, { kind: transport.getKind() })
    } catch {
      noteTransportFailure()
      endCallInternal({ error: 'The call could not be answered' })
    }
  }, [endCallInternal, ensureTransport, flushIce, noteTransportFailure, patchCall, sendCall])

  // Caller side. The same path answers an ICE restart, since the answerer just
  // re-applies the remote description and returns a new answer.
  const handleAnswer = useCallback(async (payload) => {
    const current = callRef.current
    const transport = transportRef.current
    if (!current || !matchesCall(payload, current) || !transport) return
    try {
      await transport.handleRemoteAnswer(payload.sdp)
      remoteSetRef.current = true
      await flushIce()
      toneControllerRef.current.stopAll()
      toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'answered-200' })
      patchCall({ isPlayingEarlyMedia: false })
      traceEvent(current.id, CALL_TRACE.ANSWER_RECEIVED)
    } catch {
      noteTransportFailure()
      endCallInternal({ error: 'The call could not be established' })
    }
  }, [endCallInternal, flushIce, noteTransportFailure, patchCall])

  const handleIce = useCallback((payload) => {
    const current = callRef.current
    if (!current || !matchesCall(payload, current) || !payload.candidate) return
    const transport = transportRef.current
    if (!transport || !remoteSetRef.current) {
      pendingIceRef.current.push(payload.candidate)
      return
    }
    transport.addIceCandidate(payload.candidate).catch(() => {})
  }, [])

  // Mute / camera state of the peer. Never triggers a renegotiation.
  const handleMedia = useCallback((payload) => {
    const current = callRef.current
    if (!current || !matchesCall(payload, current)) return
    patchCall({
      remoteMuted: Boolean(payload.muted),
      remoteVideo: typeof payload.video === 'boolean' ? payload.video : current.remoteVideo,
      kind: payload.kind === CALL_KINDS.VIDEO ? CALL_KINDS.VIDEO : current.kind,
    })
    traceEvent(current.id, CALL_TRACE.MUTE, { muted: Boolean(payload.muted), remote: true })
    if (typeof payload.video === 'boolean') {
      traceEvent(current.id, CALL_TRACE.CAMERA, { localVideo: payload.video, remote: true })
    }
  }, [patchCall])

  const handleProgress = useCallback(async (payload) => {
    const current = callRef.current
    if (!current || current.direction !== 'outgoing' || !matchesCall(payload, current)) return
    const statusCode = Number(payload.statusCode || payload.status || 0)
    const earlyMedia = statusCode === 183 || payload.earlyMedia === true

    if (earlyMedia) {
      toneControllerRef.current.stopRingback()
      toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'early-media-183' })
      patchCall({ isPlayingEarlyMedia: true })
      if (payload.sdp) {
        const transport = transportRef.current
        if (transport) {
          try {
            await transport.handleRemoteAnswer(payload.sdp)
            remoteSetRef.current = true
            await flushIce()
          } catch (error) {
            traceEvent(current.id, 'early_media_sdp_failed', { error: error?.message || String(error) })
          }
        }
      }
      traceEvent(current.id, 'early_media_183', { hasSdp: Boolean(payload.sdp) })
      return
    }

    if (statusCode === 180) {
      if (!toneStateRef.current.earlyMediaActive) {
        toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'ringing-180' })
        toneControllerRef.current.startRingback()
      }
    }
  }, [flushIce, patchCall])

  const bindCallChannel = useCallback((channel) => {
    channel
      .on('broadcast', { event: CALL_EVENTS.OFFER }, ({ payload }) => { handleOffer(payload) })
      .on('broadcast', { event: CALL_EVENTS.ANSWER }, ({ payload }) => { handleAnswer(payload) })
      .on('broadcast', { event: CALL_EVENTS.ICE }, ({ payload }) => { handleIce(payload) })
      .on('broadcast', { event: CALL_EVENTS.MEDIA }, ({ payload }) => { handleMedia(payload) })
      .on('broadcast', { event: CALL_EVENTS.PROGRESS }, ({ payload }) => { handleProgress(payload) })
      .on('broadcast', { event: CALL_EVENTS.EARLY_MEDIA }, ({ payload }) => { handleProgress({ ...payload, statusCode: 183, earlyMedia: true }) })
  }, [handleOffer, handleAnswer, handleIce, handleMedia, handleProgress])

  const openCallChannel = useCallback(async (callId) => {
    if (!supabase) return null
    const channel = supabase.channel(callChannelName(callId), { config: { broadcast: { self: false } } })
    bindCallChannel(channel)
    const status = await subscribeChannel(channel)
    if (status !== 'SUBSCRIBED') {
      try { supabase.removeChannel(channel) } catch { /* already removed */ }
      return null
    }
    callChannelRef.current = channel
    return channel
  }, [bindCallChannel])

  const startOffer = useCallback(async (callId, kind) => {
    try {
      const transport = await ensureTransport(callId, kind)
      const offer = await transport.createOffer()
      const sent = await sendCall(CALL_EVENTS.OFFER, { callId, sdp: offer, kind: transport.getKind() })
      // The callee accepted, so a lost offer would leave both ends hanging on
      // "connecting": end the call with a clear reason instead of dead air.
      if (callSendFailed(sent, Boolean(backendRef.current))) {
        endCallInternal({ error: 'The call could not be connected' })
        return
      }
      traceEvent(callId, CALL_TRACE.OFFER_SENT, { kind: transport.getKind(), engine: transport.engine })
    } catch (error) {
      noteTransportFailure()
      endCallInternal({ error: deniedMessage(error, kind) })
    }
  }, [endCallInternal, ensureTransport, noteTransportFailure, sendCall])

  // ---- Caller (outgoing) ----

  const initiateCall = useCallback(async (target = {}) => {
    const peerId = String(target.peerId || '').trim()
    if (!supabase || !userIdRef.current || callRef.current || !peerId) return

    const kind = target.video ? CALL_KINDS.VIDEO : CALL_KINDS.VOICE
    const id = createCallId()
    const expiresAt = new Date(Date.now() + RING_TIMEOUT_MS).toISOString()
    const speakerphone = readCallSpeakerPreference()
    setCallState({
      id,
      chatId: String(target.chatId || ''),
      direction: 'outgoing',
      peerId,
      peerName: target.peerName || 'Contact',
      peerAvatar: target.peerAvatar || null,
      kind,
      state: 'ringing',
      error: '',
      audioRouteError: '',
      audioRoutePending: speakerphoneSupported,
      muted: false,
      speakerphone,
      audioOutput: describeCallAudioRoute(speakerphone),
      localVideo: kind === CALL_KINDS.VIDEO,
      remoteVideo: false,
      remoteMuted: false,
      quality: DEFAULT_QUALITY,
      engine: CALL_ENGINES.WEBRTC,
      reconnecting: false,
      startedAt: null,
      duration: 0,
      // True once the RING actually reached the peer, so a finished call is only
      // recorded in the conversation when the other side was really rung.
      rang: false,
      seq: 1,
      status: 'RINGING',
      expiresAt,
    })
    traceStart({
      callId: id,
      direction: 'outgoing',
      kind,
      peerRef: refHash(peerId),
      chatIdRef: refHash(target.chatId),
      engine: CALL_ENGINES.WEBRTC,
      platform: detectPlatform(),
    })
    traceEvent(id, CALL_TRACE.INITIATED, { kind })
    primeAudio()

    if (speakerphoneSupported) {
      try {
        // Force the initial route: this is the first native call of the session.
        await applyAudioRoute(speakerphone, { force: true })
        if (callRef.current?.id === id && callRef.current.state !== 'ended') {
          patchCall({ audioRoutePending: false, audioRouteError: '' })
        }
      } catch (error) {
        console.error('Could not apply the selected call audio route.', error)
        if (callRef.current?.id === id && callRef.current.state !== 'ended') {
          patchCall({
            audioRoutePending: false,
            audioRouteError: error?.message || 'The selected audio route could not be applied.',
          })
        }
      }
      if (callRef.current?.id !== id || callRef.current.state === 'ended') {
        appliedRouteRef.current = null
        resetCallAudioRoute().catch((error) => console.error('Could not restore the call audio route.', error))
        return
      }
    }

    const channel = await openCallChannel(id)
    if (!channel) {
      // No per-call channel means no SDP (offer/answer/ICE) could ever be
      // exchanged, so the call cannot be established. Surface it with a clear
      // message rather than silently dropping the outgoing-call screen.
      endCallInternal({ error: 'Could not start the call. Check your connection and try again.' }, false)
      return
    }

    // Capture the caller's own microphone (and camera for a video call) and
    // build the peer connection BEFORE ringing, while we are still inside the
    // "Call" tap's user gesture. Deferring this until the callee accepts means
    // the permission prompt fires outside the gesture (and can be ignored or
    // blocked), the mute control on the outgoing ringing screen has no track to
    // drive, and connection setup only starts after the remote answers. The
    // transport built here is reused for the offer, so the callee accepting does
    // not trigger a second prompt.
    try {
      const transport = await ensureTransport(id, kind)
      if (callRef.current?.id !== id || callRef.current.state === 'ended') return
      setLocalStream(transport.getLocalStream())
    } catch (error) {
      noteTransportFailure()
      // The contact was never rung, so there is no one to notify.
      endCallInternal({ error: deniedMessage(error, kind) }, false)
      return
    }

    const ring = buildRingPayload({
      callId: id,
      chatId: target.chatId,
      kind,
      caller: {
        id: userIdRef.current,
        name: user?.fullName || user?.firstName || user?.email,
        avatar: user?.avatarUrl,
      },
    })
    // The default Supabase inbox has no delivery receipt: a `false` means the
    // send channel never subscribed (typically a transient blip), so the ring is
    // retried with a short backoff. The stateful backend queues a `false` send
    // and flushes it on reconnect, so it is attempted only once here.
    const usingBackend = Boolean(backendRef.current)
    let delivered = false
    for (let attempt = 0; attempt < (usingBackend ? 1 : RING_DELIVERY_ATTEMPTS); attempt += 1) {
      if (attempt > 0) await delay(RING_RETRY_DELAY_MS * attempt)
      delivered = await sendInbox(peerId, CALL_EVENTS.RING, ring)
      if (delivered) break
      // Tear-down raced us (e.g. the user cancelled): stop retrying.
      if (callRef.current?.id !== id || callRef.current.state === 'ended') return
    }
    if (!delivered) {
      endCallInternal({ error: 'That contact could not be reached. Check your connection and try again.' })
      return
    }
    patchCall({ rang: true })
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'ringing-180' })
    toneControllerRef.current.startRingback()

    // Wake the callee's devices with APNs/FCM so a backgrounded, suspended or
    // terminated app can still ring. Best-effort: the Realtime inbox ring above
    // is the primary path, so a failed push must never abort the call.
    dispatchCallNotification({
      getAccessToken: async () => (await supabase?.auth.getSession())?.data?.session?.access_token,
      userId: peerId,
      callId: id,
      chatId: target.chatId,
      kind,
      fromName: user?.fullName || user?.firstName || user?.email,
      fromAvatar: user?.avatarUrl,
      status: 'RINGING',
      seq: 1,
      expiresAt,
    }).catch(() => {})

    if (typeof window !== 'undefined') {
      ringTimerRef.current = window.setTimeout(() => {
        if (callRef.current?.id === id && callRef.current.state === 'ringing') endCallInternal({ error: 'No answer' })
      }, RING_TIMEOUT_MS)
    }
  }, [applyAudioRoute, endCallInternal, ensureTransport, noteTransportFailure, openCallChannel, patchCall, sendInbox, setCallState, speakerphoneSupported, user])

  // ---- Callee (incoming) ----

  const handleRing = useCallback(async (payload) => {
    if (!payload?.callId || !payload.fromUserId) return
    if (callRef.current) {
      // Observed incoming call rejected because we were already on one. Recorded
      // as its own short session so the caller's attempt is not invisible.
      const busyKind = normalizeCallKind(payload.kind)
      traceStart({
        callId: String(payload.callId),
        direction: 'incoming',
        kind: busyKind,
        peerRef: refHash(payload.fromUserId),
        chatIdRef: refHash(payload.chatId),
        platform: detectPlatform(),
      })
      traceEvent(payload.callId, CALL_TRACE.RECEIVED, { kind: busyKind })
      traceEnd(String(payload.callId), { outcome: 'busy' })
      sendInbox(payload.fromUserId, CALL_EVENTS.BUSY, { callId: payload.callId })
      // Keep the attempted call in the conversation: from the caller's side it
      // reads "Contact was busy", and from ours it is a missed call. Keyed by the
      // callId, so it collapses with whatever the caller records.
      void persistCallHistory(String(payload.chatId || ''), {
        callId: String(payload.callId),
        kind: busyKind,
        outcome: CALL_OUTCOMES.BUSY,
        duration: 0,
        callerId: String(payload.fromUserId),
        startedAt: null,
        endedAt: new Date().toISOString(),
      }, userIdRef.current)
      return
    }
    const channel = await openCallChannel(payload.callId)
    if (!channel) {
      sendInbox(payload.fromUserId, CALL_EVENTS.DECLINE, { callId: payload.callId })
      return
    }
    const kind = normalizeCallKind(payload.kind)
    setCallState({
      id: String(payload.callId),
      chatId: String(payload.chatId || ''),
      direction: 'incoming',
      peerId: String(payload.fromUserId),
      peerName: payload.fromName || 'Contact',
      peerAvatar: payload.fromAvatar || null,
      kind,
      state: 'ringing',
      error: '',
      muted: false,
      // Start on the route the user last chose on this device.
      speakerphone: readCallSpeakerPreference(),
      audioOutput: describeCallAudioRoute(),
      // The camera is only switched on when the call is accepted.
      localVideo: false,
      remoteVideo: kind === CALL_KINDS.VIDEO,
      remoteMuted: false,
      quality: DEFAULT_QUALITY,
      engine: CALL_ENGINES.WEBRTC,
      reconnecting: false,
      startedAt: null,
      duration: 0,
      // We received the ring, so this attempt is real and belongs in history.
      rang: true,
    })
    traceStart({
      callId: String(payload.callId),
      direction: 'incoming',
      kind,
      peerRef: refHash(payload.fromUserId),
      chatIdRef: refHash(payload.chatId),
      engine: CALL_ENGINES.WEBRTC,
      platform: detectPlatform(),
    })
    traceEvent(payload.callId, CALL_TRACE.RECEIVED, { kind })
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'incoming-ring' })
    callSync.handleIncomingCallEvent({
      callId: payload.callId,
      seq: payload.seq,
      status: payload.status || 'RINGING',
      expiresAt: payload.expiresAt,
    })
    applyAudioRoute(readCallSpeakerPreference(), { force: true })
      .catch((error) => console.error('Could not apply the incoming call audio route.', error))
    if (typeof window !== 'undefined') {
      ringTimerRef.current = window.setTimeout(() => {
        if (callRef.current?.id === payload.callId && callRef.current.state === 'ringing') {
          endCallInternal({ error: 'Missed call' })
        }
      }, RING_TIMEOUT_MS)
    }
  }, [applyAudioRoute, endCallInternal, openCallChannel, sendInbox, setCallState])

  // Another device belonging to the callee answered or declined this call. Stop
  // ringing here WITHOUT notifying the peer or writing a history row: this device
  // never took part, so recording a miss would be wrong.
  const handleClaim = useCallback((payload) => {
    const current = callRef.current
    if (!current || current.direction !== 'incoming' || current.state !== 'ringing' || !matchesCall(payload, current)) return
    if (typeof window !== 'undefined') window.clearTimeout(ringTimerRef.current)
    ringTimerRef.current = null
    toneControllerRef.current.stopAll()
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'hangup' })
    callSync.stopAlert(current.id, 'claimed')
    cleanupMedia()
    setCallState(null)
  }, [cleanupMedia, setCallState])

  // The other party handed this call off to a third contact. We become the
  // caller of the new leg: drop the old session, adopt the transfer target as
  // the peer and wait for their READY, which then flows through the normal
  // offer path. Deliberately plain — any failure ends the call rather than
  // leaving a half-transferred session on screen.
  const handleTransfer = useCallback(async (payload) => {
    const current = callRef.current
    if (!current || current.state === 'ended' || !matchesCall(payload, current)) return
    const newCallId = String(payload.newCallId || '').trim()
    const toUserId = String(payload.toUserId || '').trim()
    if (!newCallId || !toUserId) return
    // The leg we left completed normally; record it so both peers keep the same
    // single history row (keyed by the old callId — the duplicate collapses).
    recordCallHistory(current, CALL_OUTCOMES.COMPLETED)
    traceEvent(current.id, CALL_TRACE.TRANSFERRED_OUT, { to: refHash(toUserId) })
    traceEnd(current.id, { outcome: 'transferred' })
    const kind = normalizeCallKind(payload.kind || current.kind)
    const speakerphone = current.speakerphone === true
    cleanupMedia()
    setCallState({
      id: newCallId,
      // The target may share no conversation with us, so the transferred leg is
      // not written to chat history (recordCallHistory skips an empty chatId).
      chatId: '',
      direction: 'outgoing',
      peerId: toUserId,
      peerName: payload.toName || 'Contact',
      peerAvatar: payload.toAvatar || null,
      kind,
      state: 'connecting',
      transferring: true,
      error: '',
      audioRouteError: '',
      audioRoutePending: false,
      muted: false,
      speakerphone,
      audioOutput: describeCallAudioRoute(speakerphone),
      localVideo: kind === CALL_KINDS.VIDEO,
      remoteVideo: false,
      remoteMuted: false,
      quality: DEFAULT_QUALITY,
      engine: CALL_ENGINES.WEBRTC,
      reconnecting: false,
      startedAt: null,
      duration: 0,
      rang: true,
    })
    traceStart({
      callId: newCallId,
      direction: 'outgoing',
      kind,
      peerRef: refHash(toUserId),
      engine: CALL_ENGINES.WEBRTC,
      platform: detectPlatform(),
    })
    const channel = await openCallChannel(newCallId)
    if (!channel) {
      endCallInternal({ error: 'The transfer could not be completed' })
      return
    }
    // If the target never picks up, end the call rather than hang forever.
    if (typeof window !== 'undefined') {
      ringTimerRef.current = window.setTimeout(() => {
        if (callRef.current?.id === newCallId && callRef.current.state !== 'connected') {
          endCallInternal({ error: 'No answer' })
        }
      }, RING_TIMEOUT_MS)
    }
  }, [cleanupMedia, endCallInternal, openCallChannel, recordCallHistory, setCallState])

  const handleRinging = useCallback((payload) => {
    const current = callRef.current
    if (!current || current.direction !== 'outgoing' || !matchesCall(payload, current)) return
    if (toneStateRef.current.earlyMediaActive) return
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'ringing-180' })
    toneControllerRef.current.startRingback()
  }, [])

  const handleReady = useCallback(async (payload) => {
    const current = callRef.current
    if (!current || !matchesCall(payload, current)) return
    // On the callee side READY means a sibling device of ours answered (the
    // stateful signalling server broadcasts call:state to every connection), so
    // this device stands down rather than treating it as an accepted offer.
    if (current.direction === 'incoming') {
      handleClaim(payload)
      return
    }
    if (typeof window !== 'undefined') window.clearTimeout(ringTimerRef.current)
    ringTimerRef.current = null
    toneControllerRef.current.stopAll()
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'answered-200' })
    callSync.stopAlert(current.id, 'accepted')
    patchCall({ state: 'connecting', error: '' })
    traceEvent(current.id, CALL_TRACE.READY)
    await startOffer(current.id, current.kind)
  }, [handleClaim, patchCall, startOffer])

  const handleDecline = useCallback((payload) => {
    const current = callRef.current
    if (!current || !matchesCall(payload, current)) return
    // A ringing call declined elsewhere (a sibling device of ours) simply stops
    // ringing here; a real decline is only the caller's outcome to record.
    if (current.direction === 'incoming' && current.state === 'ringing') {
      handleClaim(payload)
      return
    }
    toneControllerRef.current.stopAll()
    callSync.handleCallState({ callId: current.id, seq: payload.seq, status: 'DECLINED' })
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'declined-603' })
    endCallInternal({ error: 'Call declined' })
  }, [endCallInternal, handleClaim])

  const handleBusy = useCallback((payload) => {
    const current = callRef.current
    if (!current || !matchesCall(payload, current)) return
    if (current.direction === 'incoming' && current.state === 'ringing') {
      handleClaim(payload)
      return
    }
    toneControllerRef.current.stopAll()
    callSync.handleCallState({ callId: current.id, seq: payload.seq, status: 'DECLINED' })
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'declined-486' })
    endCallInternal({ error: 'That contact is already on a call' })
  }, [endCallInternal, handleClaim])

  const handleHangup = useCallback((payload) => {
    const current = callRef.current
    if (!current || !matchesCall(payload, current)) return
    toneControllerRef.current.stopAll()
    callSync.handleCallState({ callId: current.id, seq: payload.seq, status: 'ENDED' })
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'hangup' })
    endCallInternal({ error: '' }, false)
  }, [endCallInternal])

  // Always-on inbox so a call can ring on any page while signed in.
  useEffect(() => {
    if (!supabase || !userId) return undefined
    const channel = supabase.channel(inboxChannelName(userId), { config: { broadcast: { self: false } } })
    channel
      .on('broadcast', { event: CALL_EVENTS.RING }, ({ payload }) => { handleRing(payload) })
      .on('broadcast', { event: CALL_EVENTS.RINGING }, ({ payload }) => { handleRinging(payload) })
      .on('broadcast', { event: CALL_EVENTS.READY }, ({ payload }) => { handleReady(payload) })
      .on('broadcast', { event: CALL_EVENTS.DECLINE }, ({ payload }) => { handleDecline(payload) })
      .on('broadcast', { event: CALL_EVENTS.BUSY }, ({ payload }) => { handleBusy(payload) })
      .on('broadcast', { event: CALL_EVENTS.HANGUP }, ({ payload }) => { handleHangup(payload) })
      .on('broadcast', { event: CALL_EVENTS.CANCEL }, ({ payload }) => { handleHangup(payload) })
      .on('broadcast', { event: CALL_EVENTS.CLAIM }, ({ payload }) => { handleClaim(payload) })
      .on('broadcast', { event: CALL_EVENTS.TRANSFER }, ({ payload }) => { handleTransfer(payload) })
      .subscribe()

    return () => {
      try { supabase.removeChannel(channel) } catch { /* already removed */ }
    }
  }, [userId, handleRing, handleRinging, handleReady, handleDecline, handleBusy, handleHangup, handleClaim, handleTransfer])

  // Native push fallback: register this device so a caller can ring it, and
  // route a pushed incoming call - including one that launched the app from a
  // cold start - into the same handler the Realtime inbox uses. Inert on the web.
  useEffect(() => {
    if (!supabase || !userId) return undefined
    let stop = () => {}
    let active = true
    startCallPush({
      client: supabase,
      getUserId: () => userIdRef.current,
      onCall: (call) => {
        if (call.status && call.status !== 'RINGING') {
          callSync.handleCallState(call)
          return
        }
        handleRing(call)
      },
      onAction: (action) => {
        if (!action || typeof action.type !== 'string') return
        // Route every native control (answer / decline / end / mute) through the
        // same handlers the in-app buttons use. An action can arrive before its
        // call exists - notably on a cold start launched straight from the
        // incoming-call notification - so it is queued and replayed rather than
        // dropped, which is what made answering unusable in that case.
        const handled = nativeActionRef.current?.(action) === true
        if (!handled) pendingNativeActionRef.current = action
      },
    }).then((fn) => {
      if (active) stop = fn
      else fn()
    })
    return () => {
      active = false
      stop()
    }
  }, [userId, handleRing])

  // Replays a native call action that arrived before its call was ready (an
  // answer/decline from a cold-start notification, or a mute before the
  // transport existed). Retried on each call-state change until it lands, so a
  // tap on the native call UI is never lost to a startup race.
  useEffect(() => {
    if (!call) return
    const pending = pendingNativeActionRef.current
    if (!pending) return
    if (nativeActionRef.current?.(pending) === true) pendingNativeActionRef.current = null
  }, [call])

  // Opt-in Centrifugo transport: when VITE_REALTIME_URL is configured, also join
  // the user's call inbox so a wake-up reaches this device even when the browser
  // tab is backgrounded. Inert (no connection) when the URL is unset, so the
  // default Supabase Realtime inbox above is the only path in that case. It also
  // stands down when the self-hosted signalling server is configured, so only
  // one inbox transport is ever carrying call control.
  useEffect(() => {
    if (!userId || isBackendSignalingConfigured() || !isRealtimeClientConfigured()) return undefined
    let active = true
    let handle = null
    startRealtimeInbox({
      getAccessToken: async () => (await supabase?.auth.getSession())?.data?.session?.access_token,
      userId,
      handlers: {
        [CALL_EVENTS.RING]: handleRing,
        [CALL_EVENTS.RINGING]: handleRinging,
        [CALL_EVENTS.READY]: handleReady,
        [CALL_EVENTS.DECLINE]: handleDecline,
        [CALL_EVENTS.BUSY]: handleBusy,
        [CALL_EVENTS.HANGUP]: handleHangup,
        [CALL_EVENTS.CLAIM]: handleClaim,
        [CALL_EVENTS.TRANSFER]: handleTransfer,
        [CALL_EVENTS.CANCEL]: handleHangup,
      },
    }).then((result) => {
      if (active) handle = result
      else result?.stop?.()
    }).catch(() => { /* the realtime transport is best-effort */ })
    return () => {
      active = false
      handle?.stop?.()
    }
  }, [userId, handleRing, handleRinging, handleReady, handleDecline, handleBusy, handleHangup, handleClaim, handleTransfer])

  // Opt-in self-hosted signalling server (backend/): when VITE_SIGNALING_URL is
  // set this becomes the active signalling transport. It registers the user,
  // tracks presence, relays call control and the WebRTC handshake, and reports
  // the peer's mute/camera state through the same handlers the Supabase Realtime
  // path uses, so the orchestration above is unchanged. Inert (never connected)
  // when the URL is unset, so the default path is the only one in that case.
  useEffect(() => {
    if (!userId || !isBackendSignalingConfigured()) return undefined
    let active = true
    let handle = null
    startBackendSignaling({
      userId,
      displayName,
      getAccessToken: async () => (await supabase?.auth.getSession())?.data?.session?.access_token,
      // Prefer the server-issued short-lived TURN credentials over the static
      // build-time ones, so relay access never ships a long-lived secret.
      requestTurn: true,
      handlers: {
        [CALL_EVENTS.RING]: handleRing,
        [CALL_EVENTS.RINGING]: handleRinging,
        [CALL_EVENTS.READY]: handleReady,
        [CALL_EVENTS.DECLINE]: handleDecline,
        [CALL_EVENTS.BUSY]: handleBusy,
        [CALL_EVENTS.HANGUP]: handleHangup,
        [CALL_EVENTS.OFFER]: handleOffer,
        [CALL_EVENTS.ANSWER]: handleAnswer,
        [CALL_EVENTS.ICE]: handleIce,
        [CALL_EVENTS.MEDIA]: handleMedia,
        [CALL_EVENTS.CLAIM]: handleClaim,
        [CALL_EVENTS.TRANSFER]: handleTransfer,
        [CALL_EVENTS.CANCEL]: handleHangup,
        onTurnCredentials: (payload) => { applyTurnCredentials(payload) },
        onError: (payload) => {
          if (payload?.code === 'ALREADY_TERMINATED') {
            callSync.stopAlert(payload.callId || callRef.current?.id, 'terminated_during_accept')
            const current = callRef.current
            if (current?.id === payload.callId) {
              endCallInternal({ error: 'Call ended or answered on another device' }, false)
            }
          }
        },
      },
    }).then((result) => {
      if (!active) { result?.stop?.(); return }
      handle = result
      backendRef.current = result?.signaling || null
    }).catch(() => { /* the signalling transport is best-effort */ })
    return () => {
      active = false
      backendRef.current = null
      handle?.stop?.()
    }
  }, [userId, displayName, handleRing, handleRinging, handleReady, handleDecline, handleBusy, handleHangup, handleClaim, handleTransfer, handleOffer, handleAnswer, handleIce, handleMedia, endCallInternal])

  // Reconnect an active call after a full page reload or an app-session remount.
  // Browsers cannot keep a live RTCPeerConnection across a reload, so rebuilding
  // the transport and repeating the appropriate READY/OFFER step is the only
  // reliable way to preserve call coverage without ending the session.
  useEffect(() => {
    if (!userId) return
    if (callRef.current) return
    const saved = readActiveCallSession()
    if (!saved || String(saved.ownerId) !== String(userId)) {
      clearActiveCallSession()
      return
    }

    const restored = {
      id: String(saved.callId),
      chatId: String(saved.chatId || ''),
      direction: saved.direction === 'incoming' ? 'incoming' : 'outgoing',
      peerId: String(saved.peerId),
      peerName: saved.peerName || 'Contact',
      peerAvatar: saved.peerAvatar || null,
      kind: normalizeCallKind(saved.kind),
      state: saved.state === 'connected' ? 'connected'
        : saved.state === 'connecting' ? 'connecting'
          : 'ringing',
      error: '',
      muted: Boolean(saved.muted),
      speakerphone: saved.speakerphone === true,
      audioOutput: describeCallAudioRoute(saved.speakerphone === true),
      localVideo: Boolean(saved.localVideo),
      remoteVideo: Boolean(saved.remoteVideo),
      remoteMuted: false,
      quality: DEFAULT_QUALITY,
      engine: CALL_ENGINES.WEBRTC,
      reconnecting: saved.state === 'connected',
      startedAt: saved.startedAt || null,
      duration: saved.startedAt ? Math.max(0, Math.floor((Date.now() - saved.startedAt) / 1000)) : 0,
      rang: Boolean(saved.rang),
    }

    setCallState(restored)

    let cancelled = false
    const reconnect = async () => {
      const channel = await openCallChannel(restored.id)
      if (cancelled || callRef.current?.id !== restored.id) return
      if (!channel) {
        endCallInternal({ error: 'The call connection could not be restored' })
        return
      }

      if (restored.direction === 'outgoing' && restored.state === 'ringing') {
        try {
          const transport = await ensureTransport(restored.id, restored.kind)
          if (cancelled || callRef.current?.id !== restored.id) return
          setLocalStream(transport.getLocalStream())
          toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'ringing-180' })
          toneControllerRef.current.startRingback()
          patchCall({ rang: true, reconnecting: false })
          const delivered = await sendInbox(restored.peerId, CALL_EVENTS.RING, buildRingPayload({
            callId: restored.id,
            chatId: restored.chatId,
            kind: restored.kind,
            caller: { id: userId, name: displayName, avatar: user?.avatarUrl || null },
          }))
          if (cancelled || callRef.current?.id !== restored.id) return
          if (!delivered) {
            endCallInternal({ error: 'That contact could not be reached. Check your connection and try again.' })
          }
        } catch (error) {
          noteTransportFailure()
          endCallInternal({ error: deniedMessage(error, restored.kind) })
        }
        return
      }

      try {
        const transport = await ensureTransport(restored.id, restored.kind)
        if (cancelled || callRef.current?.id !== restored.id) return
        setLocalStream(transport.getLocalStream())

        if (restored.direction === 'incoming') {
          if (restored.state === 'ringing') {
            toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'incoming-ring' })
            callSync.handleIncomingCallEvent({
              callId: restored.id,
              seq: 1,
              status: 'RINGING',
              expiresAt: restored.expiresAt || null,
            })
            if (typeof window !== 'undefined') {
              ringTimerRef.current = window.setTimeout(() => {
                if (callRef.current?.id === restored.id && callRef.current.state === 'ringing') {
                  endCallInternal({ error: 'Missed call' })
                }
              }, RING_TIMEOUT_MS)
            }
          } else {
            patchCall({ state: 'connecting', reconnecting: true })
            await sendInbox(restored.peerId, CALL_EVENTS.READY, { callId: restored.id })
          }
        } else {
          patchCall({ state: 'connecting', reconnecting: true })
          await startOffer(restored.id, restored.kind)
        }
      } catch (error) {
        noteTransportFailure()
        endCallInternal({ error: deniedMessage(error, restored.kind) })
      }
    }
    reconnect()
    return () => { cancelled = true }
  }, [userId, user, displayName, openCallChannel, ensureTransport, sendInbox, setCallState, patchCall, setLocalStream, endCallInternal, startOffer, noteTransportFailure])

  // ---- Public API ----

  const acceptCall = useCallback(async () => {
    const current = callRef.current
    if (!current || current.direction !== 'incoming' || current.state !== 'ringing') return
    if (typeof window !== 'undefined') window.clearTimeout(ringTimerRef.current)
    ringTimerRef.current = null
    callSync.stopAlert(current.id, 'accepted')
    toneControllerRef.current.stopAll()
    toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'answered-200' })
    patchCall({ state: 'connecting', error: '' })
    void applyAudioRoute(current.speakerphone === true, { force: true, active: true })
    traceEvent(current.id, CALL_TRACE.ACCEPTED)
    primeAudio()
    try {
      const transport = await ensureTransport(current.id, current.kind)
      setLocalStream(transport.getLocalStream())
    } catch (error) {
      noteTransportFailure()
      sendInbox(current.peerId, CALL_EVENTS.DECLINE, { callId: current.id })
      endCallInternal({ error: deniedMessage(error, current.kind) })
      return
    }
    patchCall({ localVideo: current.kind === CALL_KINDS.VIDEO })
    await sendInbox(current.peerId, CALL_EVENTS.READY, { callId: current.id })
    dispatchCallNotification({
      getAccessToken: async () => (await supabase?.auth.getSession())?.data?.session?.access_token,
      userId: current.peerId,
      callId: current.id,
      chatId: current.chatId,
      kind: current.kind,
      status: 'ACCEPTED',
      seq: (current.seq || 1) + 1,
      answeredBy: { deviceId: userIdRef.current || 'web', surface: 'web' },
    }).catch(() => {})
    // Tell our own other devices (which are subscribed to our inbox) that this
    // call is now being handled here, so they stop ringing it.
    sendInbox(userIdRef.current, CALL_EVENTS.CLAIM, { callId: current.id })
  }, [applyAudioRoute, endCallInternal, ensureTransport, noteTransportFailure, patchCall, sendInbox])

  const declineCall = useCallback(() => {
    const current = callRef.current
    if (current) {
      callSync.stopAlert(current.id, 'declined')
      toneControllerRef.current.stopAll()
      toneStateRef.current = reduceCallToneState(toneStateRef.current, { type: 'declined-603' })
      sendInbox(current.peerId, CALL_EVENTS.DECLINE, { callId: current.id })
      dispatchCallNotification({
        getAccessToken: async () => (await supabase?.auth.getSession())?.data?.session?.access_token,
        userId: current.peerId,
        callId: current.id,
        chatId: current.chatId,
        kind: current.kind,
        status: 'DECLINED',
        seq: (current.seq || 1) + 1,
      }).catch(() => {})
      // Stop this same call ringing on our other signed-in devices.
      sendInbox(userIdRef.current, CALL_EVENTS.CLAIM, { callId: current.id })
      traceEnd(current.id, { outcome: 'declined' })
      recordCallHistory(current, CALL_OUTCOMES.DECLINED)
    }
    cleanupMedia()
    setCallState(null)
  }, [cleanupMedia, recordCallHistory, sendInbox, setCallState])

  const endCall = useCallback(() => {
    endCallInternal({ error: '' })
  }, [endCallInternal])

  // Blind transfer: hand an active call to another contact. The target is rung
  // first (so a failed transfer leaves the live call untouched), then the peer
  // is told to expect them, then this device drops out silently — a normal hangup
  // would end the very call being handed over.
  const transferCall = useCallback(async (target = {}) => {
    const current = callRef.current
    if (!current || current.state !== 'connected') return
    const toUserId = String(target.peerId || '').trim()
    if (!toUserId || toUserId === current.peerId) return
    // The self-hosted backend's inbox carries no transfer frame, so it cannot
    // route one; say so rather than silently doing nothing.
    if (backendRef.current) {
      patchCall({ error: 'Transfer is not available on this connection.' })
      return
    }
    const newCallId = createCallId()
    const kind = current.kind
    const rang = await sendInbox(toUserId, CALL_EVENTS.RING, buildRingPayload({
      callId: newCallId,
      chatId: '',
      kind,
      caller: { id: current.peerId, name: current.peerName, avatar: current.peerAvatar },
    }))
    if (callRef.current?.id !== current.id || callRef.current.state === 'ended') return
    if (!rang) {
      patchCall({ error: 'That contact could not be reached to transfer the call.' })
      return
    }
    const handedOff = await sendInbox(current.peerId, CALL_EVENTS.TRANSFER, {
      callId: current.id,
      newCallId,
      toUserId,
      toName: String(target.peerName || 'Contact'),
      toAvatar: target.peerAvatar || null,
      kind,
    })
    if (!handedOff) {
      // The peer was never told, so stop the target ringing and keep our call.
      sendInbox(toUserId, CALL_EVENTS.DECLINE, { callId: newCallId })
      patchCall({ error: 'The transfer could not be completed.' })
      return
    }
    traceEvent(current.id, CALL_TRACE.TRANSFERRED_IN, { to: refHash(toUserId) })
    endCallInternal({ error: 'Call transferred' }, false)
  }, [endCallInternal, patchCall, sendInbox])

  const toggleMute = useCallback(() => {
    const current = callRef.current
    const transport = transportRef.current
    if (!current || !transport) return
    const muted = !current.muted
    transport.setMuted(muted)
    patchCall({ muted })
    traceEvent(current.id, CALL_TRACE.MUTE, { muted })
    sendCall(CALL_EVENTS.MEDIA, buildMediaPayload({
      callId: current.id,
      kind: current.kind,
      muted,
      video: current.localVideo,
    }))
  }, [patchCall, sendCall])

  // Maps a native (CallKit / Telecom) action onto the same handlers the in-app
  // controls use, so the on-screen button and the OS call UI can never disagree.
  // Returns true once applied, or false when the call (or, for mute, the live
  // transport) is not ready yet, so the caller can hold the action and retry.
  const applyNativeCallAction = useCallback((action) => {
    if (!action || typeof action.type !== 'string') return false
    const current = callRef.current
    if (!current || current.state === 'ended') return false
    if (action.callId && String(action.callId) !== current.id) return false
    if (action.type === 'answer') {
      if (current.direction !== 'incoming' || current.state !== 'ringing') return false
      acceptCall()
      return true
    }
    if (action.type === 'decline') { declineCall(); return true }
    if (action.type === 'end') { endCall(); return true }
    if (action.type === 'mute') {
      // Mute toggles the live transport; without a track there is nothing to
      // switch, so hold the action until the call has connected.
      if (!transportRef.current) return false
      const muted = action.muted !== false
      if (Boolean(current.muted) === muted) return true
      toggleMute()
      return true
    }
    return false
  }, [acceptCall, declineCall, endCall, toggleMute])

  nativeActionRef.current = applyNativeCallAction

  // Upgrades an active voice call to video on the live peer connection, so the
  // audio session and the timer keep running through the switch.
  const startVideo = useCallback(async () => {
    const current = callRef.current
    const transport = transportRef.current
    if (!current || !transport || current.kind === CALL_KINDS.VIDEO) return
    let offer = null
    try {
      offer = await transport.enableVideo()
    } catch (error) {
      patchCall({ error: describeMediaError(error, CALL_KINDS.VIDEO) })
      return
    }
    setLocalStream(transport.getLocalStream())
    patchCall({ kind: CALL_KINDS.VIDEO, localVideo: true })
    traceMeta(current.id, { kind: CALL_KINDS.VIDEO })
    traceEvent(current.id, CALL_TRACE.VIDEO_STARTED, { reason: 'local' })
    if (offer) await sendCall(CALL_EVENTS.OFFER, { callId: current.id, sdp: offer, kind: CALL_KINDS.VIDEO })
    await sendCall(CALL_EVENTS.MEDIA, buildMediaPayload({
      callId: current.id,
      kind: CALL_KINDS.VIDEO,
      muted: current.muted,
      video: true,
    }))
  }, [patchCall, sendCall])

  const toggleCamera = useCallback(() => {
    const current = callRef.current
    const transport = transportRef.current
    if (!current || !transport) return
    if (current.kind !== CALL_KINDS.VIDEO) {
      startVideo()
      return
    }
    const localVideo = !current.localVideo
    transport.setVideoEnabled(localVideo)
    patchCall({ localVideo })
    traceEvent(current.id, CALL_TRACE.CAMERA, { localVideo })
    sendCall(CALL_EVENTS.MEDIA, buildMediaPayload({
      callId: current.id,
      kind: current.kind,
      muted: current.muted,
      video: localVideo,
    }))
  }, [patchCall, sendCall, startVideo])

  const switchCamera = useCallback(async () => {
    const transport = transportRef.current
    const current = callRef.current
    if (!transport || current?.kind !== CALL_KINDS.VIDEO || !current.localVideo) return
    try {
      await transport.switchCamera()
      patchCall({ error: '' })
      traceEvent(current.id, CALL_TRACE.CAMERA_SWITCHED)
    } catch (error) {
      patchCall({ error: error?.message || 'The camera could not be switched.' })
    }
  }, [patchCall])

  const value = useMemo(() => ({
    call,
    isAvailable: Boolean(supabase),
    videoSupported,
    localStream,
    remoteStream,
    initiateCall,
    acceptCall,
    declineCall,
    endCall,
    transferCall,
    toggleMute,
    toggleCamera,
    switchSpeakerphoneRoute,
    speakerphoneSupported,
    switchCamera,
    startVideo,
  }), [
    call,
    videoSupported,
    localStream,
    remoteStream,
    initiateCall,
    acceptCall,
    declineCall,
    endCall,
    transferCall,
    toggleMute,
    toggleCamera,
    switchSpeakerphoneRoute,
    speakerphoneSupported,
    switchCamera,
    startVideo,
  ])

  return (
    <CallContext.Provider value={value}>
      {children}
      {/* Remote audio output for the active call. Rendered here (not in a chat
          view) so the call keeps playing while the user navigates the app. */}
      <audio id={AUDIO_ELEMENT_ID} autoPlay />
    </CallContext.Provider>
  )
}
