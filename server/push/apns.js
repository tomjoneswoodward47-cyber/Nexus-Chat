// Apple Push Notification service (APNs) sender for incoming-call alerts.
//
// Apple has no VoIP-push requirement to reach a backgrounded/terminated app: a
// standard alert push with `mutable-content: 1` and `interruption-level:
// time-sensitive` wakes a Notification Service Extension, which renders the
// full-screen incoming-call UI without PushKit/CallKit. This module builds that
// alert, mints the ES256 provider token, and posts over HTTP/2.
//
// It is dependency free (node:crypto + node:http2) and keeps the network call
// behind an injectable `transport`, so delivery logic is unit-testable without
// touching Apple.
import http2 from 'node:http2'
import { sign as cryptoSign } from 'node:crypto'

const APNS_PRODUCTION_HOST = 'api.push.apple.com'
const APNS_SANDBOX_HOST = 'api.sandbox.push.apple.com'

export function apnsHost(env) {
  return String(env || '').toLowerCase() === 'sandbox' || String(env || '').toLowerCase() === 'development'
    ? APNS_SANDBOX_HOST
    : APNS_PRODUCTION_HOST
}

function toBase64url(input) {
  return Buffer.from(input).toString('base64url')
}

// Node emits an ECDSA signature in DER (SEQUENCE of two INTEGERs); JOSE/APNs
// require the raw fixed-width R||S pair (64 bytes for P-256). Strip DER framing
// and left-pad each component.
export function derToJose(derSignature) {
  const der = Buffer.from(derSignature)
  let offset = 0
  if (der[offset] !== 0x30) throw new Error('Invalid DER signature: expected SEQUENCE.')
  offset += 1
  let seqLen = der[offset]
  offset += 1
  if (seqLen & 0x80) {
    const lengthBytes = seqLen & 0x7f
    seqLen = 0
    for (let i = 0; i < lengthBytes; i += 1) {
      seqLen = (seqLen << 8) | der[offset]
      offset += 1
    }
  }
  const readComponent = () => {
    if (der[offset] !== 0x02) throw new Error('Invalid DER signature: expected INTEGER.')
    offset += 1
    const len = der[offset]
    offset += 1
    let value = der.subarray(offset, offset + len)
    offset += len
    while (value.length > 32 && value[0] === 0) value = value.subarray(1)
    if (value.length > 32) throw new Error('Invalid DER signature: component too long.')
    if (value.length === 32) return value
    const padded = Buffer.alloc(32)
    value.copy(padded, 32 - value.length)
    return padded
  }
  return Buffer.concat([readComponent(), readComponent()])
}

// The APNs provider authentication token (ES256). Reused for up to an hour.
export function createApnsProviderJwt({ teamId, keyId, privateKey, now = Date.now() }) {
  if (!teamId || !keyId || !privateKey) {
    throw new Error('APNs team id, key id and private key are required.')
  }
  const header = { alg: 'ES256', kid: keyId }
  const issuedAt = Math.floor(now / 1000)
  const claims = { iss: teamId, iat: issuedAt }
  const signingInput = `${toBase64url(JSON.stringify(header))}.${toBase64url(JSON.stringify(claims))}`
  const der = cryptoSign('sha256', Buffer.from(signingInput), privateKey)
  return `${signingInput}.${toBase64url(derToJose(der))}`
}

export function apnsContent(call) {
  const kind = call.kind === 'video' ? 'video' : 'voice'
  return {
    title: call.fromName || 'Nexus user',
    body: kind === 'video' ? 'Incoming video call' : 'Incoming voice call',
  }
}

// The alert payload. `aps.mutable-content` lets the Notification Service
// Extension rewrite the content; the call fields sit alongside `aps` so the app
// receives them untouched.
export function apnsPayload(call) {
  const kind = call.kind === 'video' ? 'video' : 'voice'
  const terminal = ['ACCEPTED','DECLINED','CANCELED','MISSED','ENDED'].includes(String(call.status || '').toUpperCase())
  if (terminal) {
    return {
      aps: {
        'content-available': 1,
      },
      v: call.v || 1,
      type: 'call_state',
      callId: call.callId,
      chatId: call.chatId || '',
      status: String(call.status).toUpperCase(),
      seq: call.seq || 0,
      expiresAt: call.expiresAt || '',
      answeredBy: call.answeredBy || '',
    }
  }
  return {
    aps: {
      alert: apnsContent(call),
      sound: 'default',
      'interruption-level': 'time-sensitive',
      'mutable-content': 1,
      'content-available': 1,
      category: 'NEXUS_INCOMING_CALL',
      'thread-id': `nexus-call-${call.callId}`,
    },
    v: call.v || 1,
    type: 'call',
    callId: call.callId,
    chatId: call.chatId || '',
    fromUserId: call.fromUserId || '',
    fromName: call.fromName || '',
    fromAvatar: call.fromAvatar || '',
    kind,
    status: call.status || 'RINGING',
    seq: call.seq || (call.status === 'RINGING' ? 1 : 0),
    expiresAt: call.expiresAt || '',
    answeredBy: call.answeredBy || '',
  }
}

// Default HTTP/2 transport. Kept separate from sendApnsPush so tests can inject
// a fake and so a future pooling change stays local.
export function http2Transport({ host, path, headers, body }) {
  return new Promise((resolve, reject) => {
    const client = http2.connect(`https://${host}`)
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      try { client.close() } catch { /* already closing */ }
      fn(value)
    }
    client.on('error', (error) => finish(reject, error))
    const request = client.request({ ...headers, ':path': path, ':method': 'POST' })
    let status = 0
    let received = ''
    request.on('response', (responseHeaders) => { status = responseHeaders[':status'] || 0 })
    request.setEncoding('utf8')
    request.on('data', (chunk) => { received += chunk })
    request.on('end', () => finish(resolve, { status, body: received }))
    request.on('error', (error) => finish(reject, error))
    request.end(body)
  })
}

function parseApnsError(body) {
  try {
    const parsed = JSON.parse(body)
    return parsed?.reason ? `${parsed.reason}` : String(body || '')
  } catch {
    return String(body || '')
  }
}

export async function sendApnsPush({
  deviceToken,
  payload,
  jwt,
  topic,
  host = APNS_PRODUCTION_HOST,
  transport = http2Transport,
}) {
  if (!deviceToken) throw new Error('A device token is required to send an APNs push.')
  const path = `/3/device/${encodeURIComponent(deviceToken)}`
  const headers = {
    'apns-topic': topic,
    'apns-push-type': 'alert',
    'apns-priority': '10',
    'apns-expiration': '0',
    authorization: `bearer ${jwt}`,
  }
  const { status, body } = await transport({ host, path, headers, body: JSON.stringify(payload) })
  return {
    ok: status === 200,
    status,
    providerId: status === 200 ? 'apns' : null,
    // 410 = the token is no longer valid and should be pruned by the caller.
    unregistered: status === 410,
    error: status === 200 ? null : parseApnsError(body),
  }
}
