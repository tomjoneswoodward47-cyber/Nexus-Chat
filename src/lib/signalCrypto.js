// End-to-end encryption for call SIGNALING (not media) over a relay.
//
// The signaling relay (Centrifugo) only ever sees ciphertext: the caller and
// callee derive a shared AES-256-GCM key with ECDH P-256 and encrypt each
// signaling payload before publishing it. A relay operator therefore cannot read
// the SDP/ICE/call-control data, even though it routes the messages.
//
// Deliberately dependency free and WebCrypto-only, so it runs unchanged in the
// browser, in a Capacitor WebView and under the Node test runner. Nothing here
// touches the network, React or a database.

const subtle = globalThis.crypto?.subtle

export const SIGNAL_ENVELOPE_VERSION = 1

export function isSignalCryptoAvailable() {
  return Boolean(subtle)
}

function toBase64(bytes) {
  const view = new Uint8Array(bytes)
  let binary = ''
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i])
  return btoa(binary)
}

function fromBase64(value) {
  const binary = atob(String(value))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

// A long-term ECDH identity the client persists locally. The public half is
// shared (published/registered); the private half never leaves the device.
export async function generateIdentity() {
  if (!subtle) throw new Error('WebCrypto is unavailable; cannot generate a signaling identity.')
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])
  const publicKey = toBase64(await subtle.exportKey('raw', pair.publicKey))
  const privateKey = await subtle.exportKey('jwk', pair.privateKey)
  return { publicKey, privateKey }
}

export async function importPublicKey(publicKeyBase64) {
  if (!subtle) throw new Error('WebCrypto is unavailable.')
  return subtle.importKey(
    'raw',
    fromBase64(publicKeyBase64),
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    [],
  )
}

// Derives the shared AES-GCM key from our private identity and the peer's public
// key. Both sides compute the same key without either private key crossing the
// wire; a relay can never derive it.
export async function deriveSharedKey(privateJwk, peerPublicBase64) {
  if (!subtle) throw new Error('WebCrypto is unavailable.')
  const privateKey = await subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey'],
  )
  const peerKey = await importPublicKey(peerPublicBase64)
  return subtle.deriveKey(
    { name: 'ECDH', public: peerKey },
    privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

// A symmetric key for channels shared by more than two participants (presence,
// group signaling). Derived with HKDF-SHA256 so a low-entropy secret is still
// stretched into a full-strength key.
export async function deriveChannelKey(secret, info = 'nexus-signal') {
  if (!subtle) throw new Error('WebCrypto is unavailable.')
  const base = await subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret ?? '')),
    'HKDF',
    false,
    ['deriveKey'],
  )
  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(16),
      info: new TextEncoder().encode(String(info)),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

// Encrypts any JSON-serializable signaling object into a self-describing
// envelope a relay can carry but not read.
export async function encryptJson(key, value) {
  if (!subtle) throw new Error('WebCrypto is unavailable.')
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const plaintext = new TextEncoder().encode(JSON.stringify(value ?? null))
  const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  return { v: SIGNAL_ENVELOPE_VERSION, iv: toBase64(iv), data: toBase64(ciphertext) }
}

export async function decryptJson(key, envelope) {
  if (!subtle) throw new Error('WebCrypto is unavailable.')
  if (!envelope || envelope.v !== SIGNAL_ENVELOPE_VERSION || !envelope.iv || !envelope.data) {
    throw new Error('Unrecognized signaling envelope.')
  }
  const iv = fromBase64(envelope.iv)
  const plaintext = await subtle.decrypt({ name: 'AES-GCM', iv }, key, fromBase64(envelope.data))
  return JSON.parse(new TextDecoder().decode(plaintext))
}

// A tampered ciphertext must fail closed, so callers can distinguish a valid
// peer message from tampering or a key mismatch.
export function isSignalEnvelope(value) {
  return Boolean(value) && typeof value === 'object' && value.v === SIGNAL_ENVELOPE_VERSION
    && typeof value.iv === 'string' && typeof value.data === 'string'
}
