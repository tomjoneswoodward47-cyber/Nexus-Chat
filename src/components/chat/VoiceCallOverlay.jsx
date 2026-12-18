import { useEffect, useRef, useState } from 'react'
import { Phone, PhoneOff, Mic, MicOff, Video, VideoOff, FlipHorizontal, Volume1, Volume2, ArrowLeftRight, X } from 'lucide-react'
import Avatar from './Avatar'
import { useCall } from '../../lib/callContextState'
import { CALL_KINDS } from '../../lib/callSignaling'
import { getChats } from '../../lib/persistence'
import { peerIdOf, chatDisplayName } from '../../lib/chatPreview'
import { useAuth } from '../../lib/authContextState'

// Calls can run past an hour, so unlike the voice-note timer this includes hours.
function formatDuration(seconds) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (value) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`
}

function statusLabel(call) {
  if (call.state === 'ringing') {
    const kind = call.kind === CALL_KINDS.VIDEO ? 'video call' : 'voice call'
    return call.direction === 'incoming' ? `Incoming ${kind}` : 'Calling…'
  }
  if (call.state === 'connecting') return 'Connecting…'
  if (call.state === 'connected') return call.reconnecting ? 'Reconnecting…' : formatDuration(call.duration)
  return 'Call ended'
}

// A single word describing where the call currently is. It drives the animated
// status indicator and the tile entrance animations, and is exposed on the
// overlay as `data-call-phase` so each state is addressable in tests and styling.
function callPhase(call) {
  if (call.state === 'ended') return 'ended'
  if (call.state === 'connected') return call.reconnecting ? 'reconnecting' : 'connected'
  if (call.state === 'connecting') return 'connecting'
  return call.direction === 'incoming' ? 'incoming' : 'outgoing'
}

function cameraLabel(call) {
  if (call.kind !== CALL_KINDS.VIDEO) return 'Turn on camera'
  return call.localVideo ? 'Turn off camera' : 'Turn on camera'
}

// The device the remote voice is currently coming out of. The user's preference
// moves even where the browser cannot switch outputs, so the label falls back to
// the picked route and only reports "System default" when routing is unavailable.
function audioOutputLabel(call) {
  if (call.audioOutput?.label) return call.audioOutput.label
  return call.speakerphone ? 'Loudspeaker' : 'Earpiece'
}

// React cannot set `srcObject` as a prop, so the stream is attached imperatively.
// `muted` keeps the browser from opening a second audio path: remote audio always
// plays through the provider-owned <audio> element, and the local preview is the
// user's own microphone/camera.
function VideoSurface({ stream, muted = true, mirrored = false, className = '' }) {
  const ref = useRef(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (element.srcObject !== (stream || null)) element.srcObject = stream || null
    if (stream) element.play?.().catch(() => {})
  }, [stream])

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={`${className} ${mirrored ? 'scale-x-[-1]' : ''}`}
    />
  )
}

// Two rings that expand out from the peer avatar while the call rings, so an
// incoming or outgoing call reads as "live" at a glance.
function RingPulses({ active }) {
  if (!active) return null
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      <span className="absolute inset-0 rounded-full border border-white/15" />
      <span className="absolute inset-1 rounded-full border border-white/10" />
    </span>
  )
}

// The trailing dots shown while the call is connecting or reconnecting.
function ConnectingDots() {
  return (
    <span aria-hidden="true" className="inline-flex items-center gap-1">
      <span className="call-dot h-1 w-1 rounded-full bg-current" />
      <span className="call-dot call-dot-delay-1 h-1 w-1 rounded-full bg-current" />
      <span className="call-dot call-dot-delay-2 h-1 w-1 rounded-full bg-current" />
    </span>
  )
}

// Live call-quality feedback: a three-bar signal meter that fills to match the
// current video quality tier (low / medium / high).
const QUALITY_LEVELS = { low: 1, medium: 2, high: 3 }
const QUALITY_BAR_HEIGHTS = ['h-1.5', 'h-2.5', 'h-3.5']

function QualityMeter({ quality }) {
  const level = QUALITY_LEVELS[quality] ?? 2
  return (
    <span
      role="status"
      aria-live="polite"
      aria-label={`Call quality ${quality}`}
      className="inline-flex items-center gap-1 rounded-full bg-black/40 px-2 py-0.5 text-xs text-gray-200"
    >
      <span aria-hidden="true" className="inline-flex items-end gap-[2px]">
        {QUALITY_BAR_HEIGHTS.map((height, index) => (
          <span
            key={height}
            className={`w-[3px] rounded-sm ${height} ${index < level ? 'bg-emerald-400' : 'bg-white/25'}`}
          />
        ))}
      </span>
      <span className="uppercase tracking-wide">{quality}</span>
    </span>
  )
}

function ControlButton({ onClick, label, className, disabled = false, pressed, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      className={`rounded-full p-4 text-white transition duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-wait disabled:opacity-60 disabled:active:scale-100 ${className}`}
    >
      {children}
    </button>
  )
}

export default function VoiceCallOverlay() {
  const {
    call,
    acceptCall,
    declineCall,
    endCall,
    transferCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    switchSpeakerphoneRoute,
    speakerphoneSupported,
    localStream,
    remoteStream,
  } = useCall()
  const { user } = useAuth()
  const [speakerphoneBusy, setSpeakerphoneBusy] = useState(false)
  const [speakerphoneError, setSpeakerphoneError] = useState('')
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferBusy, setTransferBusy] = useState(false)
  const [transferError, setTransferError] = useState('')
  const [transferTargets, setTransferTargets] = useState([])
  const [transferLoading, setTransferLoading] = useState(false)

  const activePeerId = call?.peerId || ''

  useEffect(() => {
    setSpeakerphoneBusy(false)
    setSpeakerphoneError('')
    setTransferOpen(false)
    setTransferBusy(false)
    setTransferError('')
  }, [call?.id])

  // Loads the transfer targets on demand: the one-to-one peers the viewer can
  // hand the call to, minus the contact already on the line. Best-effort — an
  // empty list just leaves the picker on its "no other contacts" state.
  useEffect(() => {
    if (!transferOpen || !user?.id || !activePeerId) return undefined
    let live = true
    setTransferLoading(true)
    setTransferError('')
    getChats(user.id)
      .then((chats) => {
        if (!live) return
        const seen = new Set()
        const targets = []
        for (const chat of chats || []) {
          const peerId = peerIdOf(chat, user.id)
          if (!peerId || seen.has(peerId) || String(peerId) === String(activePeerId)) continue
          seen.add(peerId)
          targets.push({ peerId, peerName: chatDisplayName(chat, user.id) })
        }
        setTransferTargets(targets)
      })
      .catch(() => { if (live) setTransferTargets([]) })
      .finally(() => { if (live) setTransferLoading(false) })
    return () => { live = false }
  }, [transferOpen, user?.id, activePeerId])

  if (!call) return null

  const phase = callPhase(call)
  const isRinging = call.state === 'ringing'
  const connected = call.state === 'connected'
  const isIncomingRinging = call.direction === 'incoming' && call.state === 'ringing'
  const inCall = call.state === 'connecting' || call.state === 'connected'
  // The outgoing pre-connection screen (state `ringing`, direction `outgoing`)
  // must offer the same audio controls as an active call: the local microphone
  // and transport already exist while the callee's phone is ringing.
  const isOutgoingRinging = call.direction === 'outgoing' && call.state === 'ringing'
  const canShowLoudspeaker =
    (call.direction === 'outgoing' && call.state === 'ringing') ||
    call.state === 'connecting' ||
    call.state === 'connected'
  const showMute = inCall || isOutgoingRinging
  const showDots = call.state === 'connecting' || Boolean(call.reconnecting)
  const pulsingStatus = isRinging || call.state === 'connecting' || Boolean(call.reconnecting)
  // A video call owns the full-screen surfaces while connecting/connected and
  // while the outgoing call is still ringing — the caller's camera is already
  // live by then. An incoming video call stays on the avatar screen until the
  // user accepts, so the camera is never opened before consent.
  const showVideo = call.kind === CALL_KINDS.VIDEO && (inCall || isOutgoingRinging)
  const showRemoteVideo = showVideo && call.remoteVideo
  // The camera on/off control is offered for a video call at every stage from
  // the outgoing ring onward, and for an active voice call so it can be upgraded
  // to video without dropping the audio session.
  const showCameraToggle = inCall || (isOutgoingRinging && call.kind === CALL_KINDS.VIDEO)
  const switchAudioRouteFromUi = async () => {
    if (speakerphoneBusy) return
    setSpeakerphoneBusy(true)
    setSpeakerphoneError('')
    try {
      await switchSpeakerphoneRoute()
    } catch (error) {
      setSpeakerphoneError(error?.message || 'The audio route could not be changed.')
    } finally {
      setSpeakerphoneBusy(false)
    }
  }

  // Hands the live call to another contact. `transferCall` rings the target
  // first, so a failure leaves this call running; on success the provider ends
  // this leg with a "Call transferred" notice.
  const transferTo = async (target) => {
    if (transferBusy) return
    setTransferBusy(true)
    setTransferError('')
    try {
      await transferCall({ peerId: target.peerId, peerName: target.peerName, peerAvatar: target.peerAvatar })
      setTransferOpen(false)
    } catch (error) {
      setTransferError(error?.message || 'The transfer could not be completed.')
    } finally {
      setTransferBusy(false)
    }
  }

  const controls = call.state !== 'ended' && (
    <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-6">
      {isIncomingRinging && (
        <ControlButton onClick={acceptCall} label="Accept call" className="bg-emerald-600 p-5 shadow-lg shadow-emerald-950/30 hover:bg-emerald-500">
          <Phone className="h-7 w-7" />
        </ControlButton>
      )}

      {speakerphoneSupported && canShowLoudspeaker && (
        <ControlButton
          onClick={switchAudioRouteFromUi}
          disabled={speakerphoneBusy || call.audioRoutePending}
          pressed={call.speakerphone === true}
          label={call.speakerphone ? 'Switch to earpiece' : 'Switch to loudspeaker'}
          className={`flex flex-col items-center gap-1 border border-white/10 ${call.speakerphone ? 'bg-slate-700 ring-1 ring-slate-400/40' : 'bg-slate-800 hover:bg-slate-700'}`}
        >
          {call.speakerphone ? <Volume2 className="h-5 w-5" /> : <Volume1 className="h-5 w-5" />}
          {/* Switch affordance: the knob slides to show which output is engaged. */}
          <span
            aria-hidden="true"
            className={`relative inline-flex h-1.5 w-7 items-center rounded-full transition-colors ${call.speakerphone ? 'bg-white/90' : 'bg-black/40'}`}
          >
            <span className={`inline-block h-3 w-3 rounded-full bg-white shadow ring-1 ring-black/10 transition-transform ${call.speakerphone ? 'translate-x-3.5' : 'translate-x-0'}`} />
          </span>
          <span className="text-[10px] leading-none">{call.speakerphone ? 'Loudspeaker' : 'Earpiece'}</span>
        </ControlButton>
      )}

      {showMute && (
        <ControlButton
          onClick={toggleMute}
          label={call.muted ? 'Unmute' : 'Mute'}
          pressed={call.muted === true}
          className={`flex flex-col items-center gap-1 border border-white/10 ${call.muted ? 'bg-red-600/90 ring-1 ring-red-400/40' : 'bg-slate-800 hover:bg-slate-700'}`}
        >
          {call.muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          <span className="text-[10px] leading-none">{call.muted ? 'Muted' : 'Mute'}</span>
        </ControlButton>
      )}

      {showVideo && call.localVideo && (
        <ControlButton onClick={switchCamera} label="Switch camera" className="border border-white/10 bg-slate-800 hover:bg-slate-700">
          <FlipHorizontal className="h-6 w-6" />
        </ControlButton>
      )}

      {showCameraToggle && (
        <ControlButton
          onClick={toggleCamera}
          label={cameraLabel(call)}
          className="border border-white/10 bg-slate-800 hover:bg-slate-700"
        >
          {call.localVideo ? <Video className="h-6 w-6" /> : <VideoOff className="h-6 w-6" />}
        </ControlButton>
      )}

      {connected && (
        <ControlButton
          onClick={() => setTransferOpen((open) => !open)}
          pressed={transferOpen}
          label="Transfer call"
          className={`flex flex-col items-center gap-1 ${transferOpen ? 'bg-primary ring-2 ring-primary/50 hover:bg-primary/90' : 'bg-gray-700 hover:bg-gray-600'}`}
        >
          <ArrowLeftRight className="h-5 w-5" />
          <span className="text-[10px] leading-none">Transfer</span>
        </ControlButton>
      )}

      <ControlButton
        onClick={isIncomingRinging ? declineCall : endCall}
        label={isIncomingRinging ? 'Decline call' : 'End call'}
        className="bg-red-600 p-5 shadow-lg shadow-red-950/30 hover:bg-red-500"
      >
        <PhoneOff className="h-7 w-7" />
      </ControlButton>
    </div>
  )

  const indicators = (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {call.state === 'connected' && call.kind === CALL_KINDS.VIDEO && (
        <QualityMeter quality={call.quality} />
      )}
      {call.engine === 'native' && (
        <span className="rounded-full bg-black/40 px-2 py-0.5 text-xs uppercase tracking-wide text-gray-200">
          Native
        </span>
      )}
      {/* Live indicator naming the output device the remote voice is playing on. */}
      {showMute && (
        <span
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1 rounded-full bg-black/40 px-2 py-0.5 text-xs text-gray-200"
        >
          {call.speakerphone ? <Volume2 className="h-3 w-3" /> : <Volume1 className="h-3 w-3" />}
          Output: {audioOutputLabel(call)}
        </span>
      )}
      {showMute && call.muted && (
        <span role="status" aria-live="polite" className="rounded-full bg-red-600/80 px-2 py-0.5 text-xs text-white">
          Mic muted
        </span>
      )}
      {inCall && call.remoteMuted && (
        <span className="rounded-full bg-black/40 px-2 py-0.5 text-xs text-gray-200">Peer muted</span>
      )}
    </div>
  )

  // Contact picker for handing the live call off to a third person. Rendered
  // inside the overlay (absolute, above the controls) so it works on both the
  // voice and the full-screen video layout.
  const transferPicker = transferOpen && connected && (
    <div className="absolute inset-0 z-10 flex items-end justify-center bg-black/60 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Transfer call"
        className="w-full max-w-sm rounded-2xl bg-gray-800 p-4 text-left shadow-xl ring-1 ring-white/10"
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Transfer call to</h3>
          <button
            type="button"
            onClick={() => setTransferOpen(false)}
            aria-label="Cancel transfer"
            className="rounded-full p-1 text-gray-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {transferLoading && <p className="py-6 text-center text-sm text-gray-400">Loading contacts…</p>}

        {!transferLoading && transferTargets.length === 0 && (
          <p className="py-6 text-center text-sm text-gray-400">No other contacts to transfer to.</p>
        )}

        {!transferLoading && transferTargets.length > 0 && (
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {transferTargets.map((target) => (
              <li key={target.peerId}>
                <button
                  type="button"
                  disabled={transferBusy}
                  onClick={() => transferTo(target)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-wait disabled:opacity-60"
                >
                  <Avatar src={target.peerAvatar} alt={target.peerName} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{target.peerName}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {transferError && <p role="alert" className="mt-2 text-sm text-red-400">{transferError}</p>}
      </div>
    </div>
  )

  if (showVideo) {
    return (
      <div data-call-phase={phase} className="call-overlay fixed inset-0 z-[60] bg-slate-950">
        <div className="absolute inset-0">
          {/* The native engine renders video into a platform surface on top of
              the WebView, so the placeholder stays behind it either way. */}
          <VideoSurface stream={remoteStream} className="h-full w-full object-cover" />
          {!showRemoteVideo && (
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className={`inline-flex rounded-full ${connected ? 'call-breathe' : ''}`}>
                <Avatar src={call.peerAvatar} alt={call.peerName} size="2xl" />
              </span>
              <p className="mt-4 text-sm text-gray-400">
                {call.kind === CALL_KINDS.VIDEO && !call.remoteVideo ? 'Camera off' : 'Waiting for video…'}
              </p>
            </div>
          )}
        </div>

        <div className="call-bar-top absolute inset-x-0 top-0 flex flex-col items-center gap-2 border-b border-white/5 bg-slate-950/70 px-6 pt-5 pb-5 backdrop-blur-md">
          <h2 className="text-base font-semibold tracking-tight text-white">{call.peerName}</h2>
          <p className={`inline-flex items-center gap-1.5 text-sm tabular-nums ${call.state === 'connected' && !call.reconnecting ? 'text-emerald-300' : 'text-slate-300'} ${call.reconnecting ? 'animate-pulse' : ''}`}>
            {statusLabel(call)}
            {showDots && <ConnectingDots />}
          </p>
          {indicators}
          {call.error && <p className="text-sm text-red-400">{call.error}</p>}
          {call.audioRouteError && <p role="alert" className="text-sm text-red-400">{call.audioRouteError}</p>}
          {speakerphoneError && <p role="alert" className="text-sm text-red-400">{speakerphoneError}</p>}
        </div>

        {/* Local self-view tile. Animated in slightly after the remote surface,
            so the two tiles feel like separate participants joining the call. */}
        <div className="call-tile call-tile-delay absolute right-4 top-24 h-40 w-28 overflow-hidden rounded-2xl border border-white/15 bg-slate-900 shadow-2xl sm:h-44 sm:w-32">
          {call.localVideo ? (
            <VideoSurface stream={localStream} mirrored className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full items-center justify-center text-[11px] text-gray-400">Camera off</div>
          )}
        </div>

        <div className="call-bar call-safe-bottom absolute inset-x-0 bottom-0 border-t border-white/5 bg-slate-950/85 px-6 pt-5 backdrop-blur-md">
          {controls}
        </div>

        {transferPicker}
      </div>
    )
  }

  return (
    <div data-call-phase={phase} className="call-overlay fixed inset-0 z-[60] flex flex-col items-center justify-center bg-slate-950 px-6">
      {/* Slow-drifting ambient glow so the voice screen does not feel flat. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <span className="absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full border border-slate-700/40" />
      </div>

      <div className="call-rise relative w-full max-w-sm text-center">
        <div className="relative mx-auto inline-flex">
          <RingPulses active={isRinging} />
          <span className={`inline-flex rounded-full ${connected ? 'call-breathe' : ''}`}>
            <Avatar src={call.peerAvatar} alt={call.peerName} size="2xl" />
          </span>
        </div>
        <h2 className="mt-6 truncate text-2xl font-semibold text-white">{call.peerName}</h2>
        <p
          className={`mt-2 inline-flex items-center gap-1.5 ${
            call.state === 'connected' ? 'font-mono text-lg text-green-400' : 'text-gray-400'
          } ${pulsingStatus ? 'animate-pulse' : ''}`}
        >
          {statusLabel(call)}
          {showDots && <ConnectingDots />}
        </p>
        <div className="mt-3">{indicators}</div>
        {call.error && <p className="mt-2 text-sm text-red-400">{call.error}</p>}
        {call.audioRouteError && <p role="alert" className="mt-2 text-sm text-red-400">{call.audioRouteError}</p>}
        {speakerphoneError && <p role="alert" className="mt-2 text-sm text-red-400">{speakerphoneError}</p>}
      </div>

      <div className="call-bar call-safe-bottom relative flex w-full justify-center">
        {controls && <div className="mt-12">{controls}</div>}
      </div>

      {transferPicker}
    </div>
  )
}
