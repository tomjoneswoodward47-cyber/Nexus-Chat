import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Source "contract" checks for call routing and missed-call tracking. The
// orchestration is React state + Realtime wiring, so the guarantees that matter
// (a call reaches the intended device, sibling devices stand down, failed routes
// surface a clear message, and a finished call becomes a durable, renderable,
// badged conversation entry) are asserted against the shipped source, alongside
// the pure-module tests in callHistory.test.mjs / chatPreview.test.mjs.

function sourceOf(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

const context = sourceOf('../src/lib/CallContext.jsx')
const signaling = sourceOf('../src/lib/callSignaling.js')
const persistence = sourceOf('../src/lib/persistence.js')
const bubble = sourceOf('../src/components/chat/MessageBubble.jsx')
const chatView = sourceOf('../src/components/chat/ChatView.jsx')
const overlay = sourceOf('../src/components/chat/VoiceCallOverlay.jsx')
const envelope = sourceOf('../src/lib/crypto/envelope.js')
const schema = sourceOf('../docs/supabase-schema.sql')

test('an outgoing call rings the recipient inbox and only records history once it rang', () => {
  // The RING is delivered to the peer inbox (the routing act), and the call is
  // flagged `rang` only after delivery succeeds, so a local media failure never
  // fabricates a call-history entry.
  assert.ok(context.includes('const ring = buildRingPayload({'))
  assert.ok(context.includes('sendInbox(peerId, CALL_EVENTS.RING, ring)'))
  assert.ok(context.includes('patchCall({ rang: true })'))
  const delivered = context.indexOf('if (!delivered)')
  const flagged = context.indexOf('patchCall({ rang: true })')
  assert.ok(delivered >= 0 && flagged > delivered, 'history is only marked real after a successful ring')
})

test('a failed routing attempt ends the call with a clear, user-facing message', () => {
  assert.ok(context.includes("endCallInternal({ error: 'That contact could not be reached. Check your connection and try again.' })"))
})

test('a ring with no delivery receipt is retried before the call is abandoned', () => {
  // Supabase broadcast is fire-and-forget: one unlucky subscribe must not lose
  // the call, so the ring is retried with a short backoff before giving up.
  assert.ok(context.includes('RING_DELIVERY_ATTEMPTS'))
  assert.ok(context.includes('for (let attempt = 0; attempt < (usingBackend ? 1 : RING_DELIVERY_ATTEMPTS)'))
})

test('a caller whose call channel cannot open is told, not silently dropped', () => {
  // Previously the outgoing screen simply vanished when the per-call channel
  // failed; now the user gets an explanation and the call ends cleanly.
  assert.ok(context.includes("endCallInternal({ error: 'Could not start the call. Check your connection and try again.' }, false)"))
})

test('a lost offer or answer ends the call instead of leaving both ends hanging', () => {
  assert.ok(context.includes('function callSendFailed'))
  assert.ok(context.includes('callSendFailed(sent, Boolean(backendRef.current))'))
  assert.ok(context.includes("endCallInternal({ error: 'The call could not be connected' })"))
  assert.ok(context.includes("throw new Error('answer not delivered')"))
})

test('a call answering or declining on one device stands the others down', () => {
  // The claim event is phone-home: a device broadcasts it to its own inbox when
  // it answers or declines, and every other signed-in device reacts by stopping
  // the ring without notifying the peer or writing a phantom miss.
  assert.ok(signaling.includes("CLAIM: 'claim'"))
  assert.ok(context.includes('const handleClaim = useCallback'))
  assert.ok(context.includes("!current || current.direction !== 'incoming' || current.state !== 'ringing'"))
  // Broadcast on accept ...
  assert.ok(context.includes('sendInbox(userIdRef.current, CALL_EVENTS.CLAIM, { callId: current.id })'))
  // ... and on decline.
  const decline = context.indexOf('const declineCall = useCallback')
  const declineBody = context.slice(decline, decline + 700)
  assert.ok(declineBody.includes('CALL_EVENTS.CLAIM'), 'declining must also stop the call ringing elsewhere')
  // Every inbox transport listens for the claim.
  assert.ok(context.includes(".on('broadcast', { event: CALL_EVENTS.CLAIM }"))
  assert.ok(context.includes('[CALL_EVENTS.CLAIM]: handleClaim'))
})

test('a ringing call that a sibling device answers is claimed, not answered here', () => {
  // The stateful signalling server broadcasts call:state to every connection of
  // both users, so on the callee side a READY means "a sibling took it".
  const ready = context.indexOf('const handleReady = useCallback')
  const readyBody = context.slice(ready, ready + 600)
  assert.ok(readyBody.includes("if (current.direction === 'incoming')"))
  assert.ok(readyBody.includes('handleClaim(payload)'))
  // A decline/busy on a ringing incoming call is the same stand-down.
  const decline = context.indexOf('const handleDecline = useCallback')
  assert.ok(context.slice(decline, decline + 500).includes("current.direction === 'incoming' && current.state === 'ringing'"))
  const busy = context.indexOf('const handleBusy = useCallback')
  assert.ok(context.slice(busy, busy + 500).includes("current.direction === 'incoming' && current.state === 'ringing'"))
})

test('the claim event is inbox-scoped and never rides the per-call channel', () => {
  assert.ok(signaling.includes("CLAIM: 'claim'"))
  const inbox = signaling.indexOf('export const INBOX_EVENTS')
  const channel = signaling.indexOf('export const CALL_CHANNEL_EVENTS')
  assert.ok(signaling.slice(inbox, channel).includes('CALL_EVENTS.CLAIM'))
  assert.ok(!signaling.slice(channel).includes('CALL_EVENTS.CLAIM'))
})

test('a finished call is persisted as one durable row keyed by the call id', () => {
  // Both peers write the same call → same row id → the second insert collapses.
  assert.ok(persistence.includes('export async function sendCallHistoryMessage'))
  assert.ok(persistence.includes('{ ignoreDuplicate: true }'))
  assert.ok(persistence.includes('function isDuplicateKeyError'))
  assert.ok(persistence.includes('record?.endedAt'))
  // The history write is best-effort: it must never disturb the call lifecycle.
  assert.ok(context.includes('sendCallHistoryMessage(chatId, userIdRef.current, {'))
})

test('call-history rows are written on every terminal path', () => {
  assert.ok(context.includes('recordCallHistory(current, historyOutcomeFromTrace(')) // normal end
  assert.ok(context.includes('recordCallHistory(current, CALL_OUTCOMES.DECLINED)')) // explicit decline
  assert.ok(context.includes('outcome: CALL_OUTCOMES.BUSY')) // observed while busy
})

test('call rows bypass E2EE and are permitted by the schema', () => {
  assert.ok(envelope.includes("'call',"), 'the envelope must treat call rows as non-encrypted')
  assert.match(schema, /type in \([^)]*'call'/)
})

test('only a genuine miss raises the unread badge, deduped per call', () => {
  assert.ok(persistence.includes('describeCallHistory(record, currentUserId)?.missed'))
  assert.ok(persistence.includes('describeCallHistory(decoded, viewerId)?.missed'))
  assert.ok(persistence.includes('markUnreadForCall'))
  // Opening the thread clears it; a message apply must not.
  assert.ok(persistence.includes('clearChatUnread'))
  assert.ok(persistence.includes('unread_count: chat.unread_count || 0,'))
  assert.ok(chatView.includes('clearChatUnread(chat.id)'))
})

test('a call row renders as a distinct card with a call-back control', () => {
  assert.ok(bubble.includes("case 'call':"))
  assert.ok(bubble.includes('describeCallHistory(decodeCallHistory(message.content), userId)'))
  assert.ok(bubble.includes('onCallBack(info.isVideo)'))
  assert.ok(bubble.includes('PhoneMissed'))
  // The chat supplies the callback with the right call kind.
  assert.ok(chatView.includes('onCallBack={startCall}'))
})

test('the missed-call card follows the chat design system, colouring only the miss', () => {
  // The destructive colour is reserved for a missed call; a normal call stays on
  // the neutral surface treatment used by the other message tiles.
  assert.ok(bubble.includes("info.missed ? 'bg-destructive/20 text-destructive' : 'bg-background/20'"))
  assert.ok(bubble.includes("info.missed ? 'text-destructive' : ''"))
})

test('a blind call transfer rings the target before handing the peer off', () => {
  // The transfer must reach the intended recipient first: if the target cannot
  // be rung, the live call is left untouched and the user is told. Only after
  // the target rings is the peer told to expect the new leg.
  const transfer = context.indexOf('const transferCall = useCallback')
  assert.ok(transfer >= 0)
  const body = context.slice(transfer, transfer + 2000)
  const ringTarget = body.indexOf('sendInbox(toUserId, CALL_EVENTS.RING')
  const handoff = body.indexOf('CALL_EVENTS.TRANSFER')
  assert.ok(ringTarget >= 0 && handoff > ringTarget, 'the target is rung before the call is handed over')
  assert.ok(body.includes("patchCall({ error: 'That contact could not be reached to transfer the call.' })"))
  assert.ok(context.includes("endCallInternal({ error: 'Call transferred' }, false)"))
})

test('the transfer leg the peer adopts is not written to a shared conversation', () => {
  // The transferrer and the target may share no conversation, so a transferred
  // leg carries an empty chatId and never fabricates a history row in the wrong
  // thread; the old leg is closed as COMPLETED so both peers keep one row.
  const handler = context.indexOf('const handleTransfer = useCallback')
  const body = context.slice(handler, handler + 1600)
  assert.ok(body.includes("chatId: ''"))
  assert.ok(body.includes('recordCallHistory(current, CALL_OUTCOMES.COMPLETED)'))
})

test('the transfer event is inbox-scoped and never rides the per-call channel', () => {
  assert.ok(signaling.includes("TRANSFER: 'transfer'"))
  const inbox = signaling.indexOf('export const INBOX_EVENTS')
  const channel = signaling.indexOf('export const CALL_CHANNEL_EVENTS')
  assert.ok(signaling.slice(inbox, channel).includes('CALL_EVENTS.TRANSFER'))
  assert.ok(!signaling.slice(channel).includes('CALL_EVENTS.TRANSFER'))
})

test('every inbox transport listens for a transfer', () => {
  assert.ok(context.includes(".on('broadcast', { event: CALL_EVENTS.TRANSFER }"))
  assert.ok(context.includes('[CALL_EVENTS.TRANSFER]: handleTransfer'))
})

test('the stateful backend declines a transfer it cannot route, with a clear message', () => {
  assert.ok(context.includes("patchCall({ error: 'Transfer is not available on this connection.' })"))
})

test('the call overlay offers a transfer control and a contact picker', () => {
  assert.ok(overlay.includes('transferCall,'), 'the overlay uses the provider transfer API')
  assert.ok(overlay.includes('label="Transfer call"'))
  assert.ok(overlay.includes('transferCall({ peerId: target.peerId, peerName: target.peerName, peerAvatar: target.peerAvatar })'))
  // The picker lists the viewer's one-to-one peers, excluding the current contact.
  assert.ok(overlay.includes('getChats(user.id)'))
  assert.ok(overlay.includes('peerIdOf(chat, user.id)'))
  assert.ok(overlay.includes('chatDisplayName(chat, user.id)'))
})
