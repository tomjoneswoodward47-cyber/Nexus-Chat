# Call connection failure: outgoing calls did not acquire caller media before ringing

Status: implemented and verified
Scope: call initiation (`initiateCall`) in `src/lib/CallContext.jsx`
Tests: `tests/callVideo.test.mjs` — run with `npm run test:camera`
Signaling transport: Supabase Realtime broadcast (unchanged)

## Symptom

An outgoing voice or video call rang the contact but never reached a stable
connection. In practice this surfaced as one or more of:

- The microphone/camera permission prompt appeared **after** the callee had
  already answered, and could be dismissed or auto-blocked because it fired far
  from the "Call" tap.
- The mute control on the outgoing **ringing** screen had no microphone track to
  act on, so it did nothing.
- Time to first audio/video was long, and on slower links the offer was not ready
  by the time the callee accepted.

## End-to-end analysis

The call flow is: Supabase Realtime **broadcast** channels for signaling, plus a
direct WebRTC peer connection for media. Two channels are used per call:

- `nexus-call-inbox:<userId>` — the always-on per-user inbox; carries control
  events `RING`, `READY`, `DECLINE`, `BUSY`, `HANGUP`.
- `nexus-call:<callId>` — the per-call channel; carries the handshake
  `OFFER`, `ANSWER`, `ICE`, `MEDIA`.

Signaling vocabulary lives in [callSignaling.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/callSignaling.js).
The transport abstraction is in [callTransport.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/callTransport.js)
(`createWebRtcTransport` / `createNativeTransport`), and the engine choice in
[callEngine.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/callEngine.js).

```mermaid
sequenceDiagram
    participant C as Caller (initiateCall)
    participant I as Caller inbox
    participant P as Callee inbox
    participant CC as Call channel
    C->>C: getUserMedia + build RTCPeerConnection  %% was MISSING before the RING
    C->>P: RING (inbox)
    P->>P: acceptCall -> getUserMedia -> READY
    P->>C: READY (inbox)
    C->>CC: OFFER
    P->>CC: ANSWER
    C->>CC: ICE / ICE
    P->>CC: ICE / ICE
    CC-->>C: ontrack -> connected
```

Connection establishment depended on the caller's local transport existing
**before** the handshake. The defect was that the outgoing path created it late.

## Root cause

`initiateCall` (the outgoing/caller path) sent the `RING` to the peer inbox
**without first acquiring the caller's local media or building the peer
connection**. Media was only acquired lazily, after the callee accepted, inside
`handleReady -> startOffer -> ensureTransport -> getUserMedia`.

Three consequences followed directly:

1. **`getUserMedia` outside the user gesture.** The permission prompt was
   triggered by the callee's `READY` event, not by the user's "Call" tap. Browsers
   may ignore or auto-block a `getUserMedia` prompt that is not tied to a user
   gesture, which stalls exactly the connection this task is about.
2. **Dead mute control on the ringing screen.** [VoiceCallOverlay.jsx](file:///c:/Users/User$/Downloads/welcome-hub/src/components/chat/VoiceCallOverlay.jsx)
   shows the mute control for `direction === 'outgoing' && state === 'ringing'`,
   on the documented assumption that the caller's track already exists. Before the
   fix there was no track to drive.
3. **Late ICE gathering.** The offer and ICE candidates were only produced after
   the remote answered, delaying and reducing the reliability of connectivity
   checks.

The pure signaling/transport logic was sound — the whole call unit suite was
green before the change — which localized the defect to this live-integration
ordering.

## Changes

### 1. Acquire the caller transport before ringing — `src/lib/CallContext.jsx`

In `initiateCall`, the caller's transport and local stream are now created
inside the "Call" tap's user gesture, before `sendInbox(...RING...)`:

```jsx
try {
  const transport = await ensureTransport(id, kind)
  if (callRef.current?.id !== id || callRef.current.state === 'ended') return
  setLocalStream(transport.getLocalStream())
} catch {
  noteTransportFailure()
  // The contact was never rung, so there is no one to notify.
  endCallInternal({ error: deniedMessage(kind) }, false)
  return
}
```

- `ensureTransport` is idempotent: it returns the existing transport if present,
  so the later `handleReady -> startOffer` path reuses it and does **not** prompt
  twice.
- Acquisition failure ends the call with the denial message and
  `notify = false`, because the peer was never rung.
- The `useCallback` dependency array was updated to include `ensureTransport`.
- See [CallContext.jsx](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/CallContext.jsx#L588-L627).

### 2. Regression test — `tests/callVideo.test.mjs`

Added a source-contract test that fails if the ordering regresses — asserting the
`ensureTransport(id, kind)` acquisition appears **before** the
`sendInbox(peerId, CALL_EVENTS.RING, ...)` inside `initiateCall`.
See [callVideo.test.mjs](file:///c:/Users/User$/Downloads/welcome-hub/tests/callVideo.test.mjs#L620-L637).

## Verification evidence (commands actually run)

| Check | Command | Result |
| --- | --- | --- |
| Call suites (incl. new test) | `node --test tests/callVideo.test.mjs tests/callControls.test.mjs tests/callOverlay.test.mjs tests/callSignaling.test.mjs tests/callIce.test.mjs tests/callAudioRoute.test.mjs` | **Pass 65 / Fail 0** |
| Full suite | `node --test tests/*.test.mjs` | **Pass 552 / Fail 0** |
| Lint (changed files) | `npx eslint src/lib/CallContext.jsx tests/callVideo.test.mjs` | **Exit 0 — clean** |
| Production build | `npx vite build` | **Exit 0** (`built in 13.80s`) |

## Behaviour after the fix

- The caller's microphone (and camera for video) and the peer connection exist
  while the callee's phone is ringing, so the permission prompt stays inside the
  user's "Call" tap.
- The mute control on the outgoing ringing screen has a real track to act on.
- ICE gathering starts immediately, so the offer is ready the moment the callee
  accepts, reducing time-to-connect on slow links.

## Scope and limitations

The automated evidence above is unit/source-contract level plus a production
build. Confirmatory **live on-hardware** testing across real networks and device
variants (lossy mobile links, NAT/TURN relay paths, iOS/Android) still requires an
authorized device session and is not reproducible in this environment; the
existing physical testing backlog is tracked in
[next-issue-priority.md](file:///c:/Users/User$/Downloads/welcome-hub/docs/next-issue-priority.md)
(item 3) and `docs/camera-device-test-report.md`. The signaling transport, call
state machine (`data-call-phase`), and Supabase-as-default policy are unchanged by
this fix.
