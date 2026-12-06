import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  accountMetadata,
  decryptPayload,
  deriveSharedKey,
  encryptPayload,
  exportPublicKey,
  fromBase64,
  generateKeyPair,
  generateNexusId,
  normalizeMessages,
  plusAddress,
  recipientsOf,
  recoverCodeFromHash,
  redact,
  timestampOf,
  toBase64,
} from '../scripts/live-smoke.mjs'

// Importing the smoke script must not run its live flow (it writes rows and
// sends mail). The flow only runs when the file is executed directly, so a
// successful import here proves the guard holds.
test('the smoke module exposes its pure helpers without running the live flow', () => {
  for (const helper of [
    accountMetadata,
    decryptPayload,
    deriveSharedKey,
    encryptPayload,
    exportPublicKey,
    generateKeyPair,
    generateNexusId,
    normalizeMessages,
    plusAddress,
    recipientsOf,
    recoverCodeFromHash,
    timestampOf,
  ]) {
    assert.equal(typeof helper, 'function')
  }
})

// --------------------------------------------------------------- E2EE mirror

test('the Node E2EE mirror derives the same shared key on both devices', async () => {
  const owner = await generateKeyPair()
  const peer = await generateKeyPair()
  const ownerPublic = await exportPublicKey(owner.publicKey)
  const peerPublic = await exportPublicKey(peer.publicKey)

  // owner priv + peer pub, and peer priv + owner pub, must yield interoperable keys.
  const ownerShared = await deriveSharedKey(owner.privateKey, peerPublic)
  const peerShared = await deriveSharedKey(peer.privateKey, ownerPublic)

  const payload = await encryptPayload(ownerShared, 'hello from the owner')
  assert.equal(await decryptPayload(peerShared, payload), 'hello from the owner')

  const reply = await encryptPayload(peerShared, 'reply from the peer')
  assert.equal(await decryptPayload(ownerShared, reply), 'reply from the peer')
})

test('a third party cannot decrypt a message it was not addressed to', async () => {
  const owner = await generateKeyPair()
  const peer = await generateKeyPair()
  const outsider = await generateKeyPair()
  const peerPublic = await exportPublicKey(peer.publicKey)
  const outsiderPublic = await exportPublicKey(outsider.publicKey)

  const ownerShared = await deriveSharedKey(owner.privateKey, peerPublic)
  const outsiderShared = await deriveSharedKey(outsider.privateKey, outsiderPublic)
  const payload = await encryptPayload(ownerShared, 'secret')

  await assert.rejects(() => decryptPayload(outsiderShared, payload))
})

test('the payload is the versioned AES-GCM envelope with a fresh IV each time', async () => {
  const owner = await generateKeyPair()
  const peer = await generateKeyPair()
  const ownerPublic = await exportPublicKey(owner.publicKey)
  const shared = await deriveSharedKey(peer.privateKey, ownerPublic)

  const first = JSON.parse(await encryptPayload(shared, 'same'))
  const second = JSON.parse(await encryptPayload(shared, 'same'))
  assert.equal(first.alg, 'ECDH-P256+AES-256-GCM')
  assert.ok(first.iv && first.data)
  // A reused IV would let two identical plaintexts produce identical ciphertext.
  assert.notEqual(first.iv, second.iv)
  assert.notEqual(first.data, second.data)
})

test('base64 helpers round-trip raw bytes', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 255])
  assert.deepEqual(Array.from(fromBase64(toBase64(bytes))), Array.from(bytes))
})

// ---------------------------------------------------------------- addresses

test('plusAddress derives a tagged address or gives up cleanly', () => {
  assert.equal(plusAddress('smoke@example.com', 'owner'), 'smoke+owner@example.com')
  assert.equal(plusAddress('no-at-sign', 'x'), '')
  assert.equal(plusAddress('', 'x'), '')
})

test('generateNexusId matches the ten-digit member-id shape', () => {
  assert.match(generateNexusId(), /^10\d{8}$/)
})

test('accountMetadata derives a language-neutral smoke profile', () => {
  const meta = accountMetadata('smoke+owner@example.com')
  assert.equal(meta.first_name, 'Smoke')
  assert.equal(meta.last_name, 'smoke+owner')
  assert.match(meta.member_id, /^10\d{8}$/)
})

// ---------------------------------------------------------------- mailbox

test('normalizeMessages accepts the documented inbox shapes', () => {
  const list = [{ id: 1 }]
  assert.equal(normalizeMessages(list), list)
  assert.deepEqual(normalizeMessages({ messages: [2] }), [2])
  assert.deepEqual(normalizeMessages({ emails: [3] }), [3])
  assert.deepEqual(normalizeMessages({ data: [4] }), [4])
  assert.deepEqual(normalizeMessages({ items: [5] }), [5])
  assert.deepEqual(normalizeMessages({}), [])
  assert.deepEqual(normalizeMessages(null), [])
})

test('recipientsOf reads string, array and object recipients', () => {
  assert.deepEqual(recipientsOf({ to: 'A@B.com' }), ['a@b.com'])
  assert.deepEqual(recipientsOf({ recipient: ['x@y.com', ' z@y.com '] }), ['x@y.com', 'z@y.com'])
  assert.deepEqual(recipientsOf({ toAddress: { address: 'q@r.com' } }), ['q@r.com'])
  assert.deepEqual(recipientsOf({}), [])
})

test('timestampOf reads the documented timestamp fields in priority order', () => {
  assert.equal(timestampOf({ created_at: '2020' }), '2020')
  assert.equal(timestampOf({ createdAt: '2021' }), '2021')
  assert.equal(timestampOf({ date: '2022' }), '2022')
  assert.equal(timestampOf({ received_at: '2023' }), '2023')
  assert.equal(timestampOf({}), '')
})

test('redact never returns a full secret', () => {
  assert.equal(redact('1234567890'), '12345678…')
  assert.equal(redact('short'), '…')
  assert.equal(redact(''), '')
  assert.equal(redact(null), '')
})

// ---------------------------------------------------------------- code store

test('recoverCodeFromHash recovers the code from its stored HMAC', () => {
  const secret = 'unit-test-secret'
  const email = 'Smoke@Example.com '
  const purpose = 'signup'
  const code = '0421'
  const hash = createHmac('sha256', secret)
    .update(`${purpose}:${email.toLowerCase().trim()}:${code}`)
    .digest('hex')
  assert.equal(recoverCodeFromHash(hash, email, purpose, secret), code)
})

test('recoverCodeFromHash returns null for an unknown hash', () => {
  assert.equal(recoverCodeFromHash('deadbeef', 'a@b.com', 'signup', 'unit-test-secret'), null)
})
