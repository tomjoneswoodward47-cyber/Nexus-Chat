# Call routing audit and missed-call tracking

Status: implemented and verified

Scope: call routing for incoming/outgoing voice and video calls, edge-case
handling (offline recipient, multiple concurrent sessions, call transfer), and
the persistent missed-call entries shown in chat threads.

Tests: `tests/callRouting.test.mjs`, `tests/callSignaling.test.mjs`,
`tests/callHistory.test.mjs`, `tests/chatPreview.test.mjs`,
`tests/notifications.test.mjs` — run with `node --test tests/*.test.mjs`.

Signaling transport: Supabase Realtime broadcast (default). The opt-in
self-hosted Node signalling server and the opt-in Centrifugo transport are
unchanged except where noted.

## Signal vocabulary

Two Realtime channels carry every call, in [callSignaling.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/callSignaling.js):

- `nexus-call-inbox:<userId>` — the always-on per-user inbox: `RING`, `READY`,
  `DECLINE`, `BUSY`, `HANGUP`, `CLAIM`, `TRANSFER`.
- `nexus-call:<callId>` — the per-call channel: `OFFER`, `ANSWER`, `ICE`, `MEDIA`.

`CLAIM` and `TRANSFER` are inbox-scoped and never ride the per-call channel
(asserted in `tests/callSignaling.test.mjs`).

## Audit findings and fixes

| # | Defect / gap | Where | Fix |
| --- | --- | --- | --- |
| 1 | Caller's outgoing screen vanished with no explanation when the per-call channel failed to subscribe — no SDP could ever be exchanged. | `initiateCall` in [CallContext.jsx](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/CallContext.jsx#L748-L755) | `openCallChannel` failure now ends the call with `'Could not start the call. Check your connection and try again.'` |
| 2 | A fire-and-forget Supabase `RING` that failed to subscribe silently lost the call. | `initiateCall` | The ring is retried with backoff (`RING_DELIVERY_ATTEMPTS = 3`, `RING_RETRY_DELAY_MS = 900`); on total failure the call ends with `'That contact could not be reached. Check your connection and try again.'` |
| 3 | A lost `OFFER` (caller) left both ends hanging on "connecting". | `startOffer` | A failed send (Supabase path) ends the call with `'The call could not be connected'`. |
| 4 | A lost `ANSWER` (callee) left both ends hanging. | `handleOffer` | A failed send throws `'answer not delivered'`, caught into `'The call could not be answered'`. |
| 5 | Multiple signed-in sessions of the callee all kept ringing a call one device had already answered → phantom misses. | `handleClaim` | On accept/decline a device broadcasts `CLAIM` to its **own** inbox; sibling devices stop ringing without notifying the peer or writing history. |
| 6 | Both peers recording the same call could create two history rows. | `sendCallHistoryMessage` in [persistence.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/persistence.js) | Rows are keyed by the shared `callId`; the second insert collapses via `ignoreDuplicate` / `isDuplicateKeyError`. |
| 7 | No call-transfer capability at all. | new `transferCall` / `handleTransfer` | Blind transfer implemented over the inbox (see below). |

The `callSendFailed(result, usingBackend)` helper keeps the two transports
distinct: a `false` from Supabase means the message was never sent, whereas the
stateful backend queues a `false` send and flushes it on reconnect, so only the
Supabase path treats `false` as a hard failure.

## Edge cases

### Offline / unreachable recipient

The ring is delivered once (stateful backend) or up to three times with a
backoff (Supabase). If none is delivered the call ends with a clear, user-facing
message and is recorded as `unreachable`; the history row
(`describeCallHistory`) then reads `"<Voice|Video> call — not delivered"` for the
caller and `"Missed <voice|video> call"` for the recipient.

### Multiple concurrent sessions

- **Same user, several devices (callee side):** `CLAIM` stands the other devices
  down (finding 5).
- **Callee already on another call:** `handleRing` replies `BUSY`, writes a
  `busy` history row keyed by the incoming `callId`, and records its own missed
  call; the caller sees `'That contact is already on a call'`.

### Call transfer (blind)

Transfer is initiated from the live call overlay. `transferCall` rings the target
first (a normal `RING` with a **new** `callId`), and only when that succeeds sends
a `TRANSFER` frame to the current peer carrying
`{ callId, newCallId, toUserId, toName, toAvatar, kind }`.

- **Target unreachable:** the live call is left untouched and the user is told
  `'That contact could not be reached to transfer the call.'`
- **Peer hand-off fails:** the target is sent a `DECLINE` for the new leg, the
  live call continues, and the user sees `'The transfer could not be completed.'`
- **Success:** the transferrer's leg ends with a `'Call transferred'` notice; the
  peer's `handleTransfer` adopts the new leg as an outgoing call, waits for the
  target's `READY`, and the normal offer path completes the connection. The old
  leg is recorded `COMPLETED` (keyed by the old `callId`, collapsing with the
  transferrer's row).
- The transferred leg uses `chatId: ''` because the transferrer and the target
  may share no conversation; an empty `chatId` is never written to history, so a
  transfer never fabricates a row in the wrong thread.
- **Stateful backend:** its inbox carries no `TRANSFER` frame, so `transferCall`
  surfaces `'Transfer is not available on this connection.'` rather than failing
  silently. Extending the backend protocol is tracked as a follow-up.

## Missed-call entries in chat threads

A finished call writes one `type: 'call'` row into the conversation; the row body
is plain JSON metadata (the schema exempts `call`, and `crypto/envelope.js`
treats it as non-encrypted), so it is never run through E2EE.

[MessageBubble.jsx](file:///c:/Users/User$/Downloads/welcome-hub/src/components/chat/MessageBubble.jsx)
renders the `'call'` case as a compact, immutable card:

- a **call-type icon** (`Phone` / `Video`, or a red `PhoneMissed` for a genuine
  miss), driven by `describeCallHistory(...)`;
- the **outcome from the viewer's side** (`"Missed voice call"`,
  `"Incoming video call"`, `"Call declined"`, `"No answer"`…);
- a **secondary line** naming the call type or the talk time;
- the **message timestamp** below the card supplies the time of the call;
- a one-tap **call-back control** that calls `onCallBack(info.isVideo)`, wired in
  [ChatView.jsx](file:///c:/Users/User$/Downloads/welcome-hub/src/components/chat/ChatView.jsx)
  to `startCall`, which re-issues an outgoing call of the same kind.

Styling follows the chat design system: the destructive colour is reserved for a
genuine miss (`info.missed`); every other call uses the neutral tile treatment.

### Real-time sync, persistence and badges

- **Sync:** the row is persisted and also arrives over the message stream, so a
  missed call appears on every device associated with the user.
- **Persistence:** rows live in `messages` (`type = 'call'`, permitted by the
  schema `CHECK`), keyed by `callId`, inserted with `ignoreDuplicate` so the two
  peers collapse to one row.
- **Badges:** the unread badge is raised only for a genuine miss
  (`describeCallHistory(record, viewerId)?.missed`), deduped per
  `chatId:callId` in [persistence.js](file:///c:/Users/User$/Downloads/welcome-hub/src/lib/persistence.js),
  at both the conversation list and the thread level, and cleared only when the
  thread is opened (`clearChatUnread`) — never by a message apply.

## Verification evidence (commands actually run)

| Check | Command | Result |
| --- | --- | --- |
| Call suites + affected units | `node --test tests/callRouting.test.mjs tests/callHistory.test.mjs tests/chatPreview.test.mjs tests/notifications.test.mjs tests/callSignaling.test.mjs` | **Pass 71 / Fail 0** (after the `INBOX_EVENTS` update) |
| Full suite | `node --test tests/*.test.mjs` | **Pass 852 / Fail 0** |
| Lint + project rules | `npm run lint` | **Exit 0 — clean** |
| Production build | `npm run build` | **Exit 0** (`built in 7.83s`) |

## Scope and limitations

The automated evidence is unit / source-contract level plus a production build.
Confirmatory **live on-hardware** testing across real networks and device
variants (lossy mobile links, NAT/TURN relay paths, iOS/Android) still requires an
authorized device session and is not reproducible in this environment; the
physical testing backlog is tracked in
[next-issue-priority.md](file:///c:/Users/User$/Downloads/welcome-hub/docs/next-issue-priority.md)
and `docs/camera-device-test-report.md`.

Known follow-ups:

- Call transfer over the self-hosted stateful signalling backend (currently
  declined with an explicit message).
- Two-peer integration coverage for the transfer handshake (the existing
  `backend/test-call-e2e.ts` covers ring → accept → offer/answer → ICE → media →
  hangup but not transfer).
