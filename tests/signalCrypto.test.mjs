import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import {
  SIGNAL_ENVELOPE_VERSION,
  decryptJson,
  deriveChannelKey,
  deriveSharedKey,
  encryptJson,
  generateIdentity,
  isSignalCryptoAvailable,
  isSignalEnvelope,
} from '../src/lib/signalCrypto.js'

// Ensure WebCrypto exists under every supported Node runtime.
if (!globalThis.crypto) globalThis.crypto = webcrypto

test('two peers derive the same shared key and exchange an encrypted payload', async () => {
  const alice = await generateIdentity()
  const bob = await generateIdentity()

  const aliceKey = await deriveSharedKey(alice.privateKey, bob.publicKey)
  const bobKey = await deriveSharedKey(bob.privateKey, alice.publicKey)

  const envelope = await encryptJson(aliceKey, { type: 'offer', sdp: 'v=0', callId: 'c1' })
  assert.equal(isSignalEnvelope(envelope), true)
  assert.equal(envelope.v, SIGNAL_ENVELOPE_VERSION)
  // The relay only ever sees ciphertext plus an iv, never the plaintext.
  assert.equal(JSON.stringify(envelope).includes('v=0'), false)

  const recovered = await decryptJson(bobKey, envelope)
  assert.deepEqual(recovered, { type: 'offer', sdp: 'v=0', callId: 'c1' })
})

test('a key from a different peer cannot decrypt the envelope (tamper/key mismatch fails closed)', async () => {
  const alice = await generateIdentity()
  const bob = await generateIdentity()
  const mallory = await generateIdentity()

  const aliceKey = await deriveSharedKey(alice.privateKey, bob.publicKey)
  const malloryKey = await deriveSharedKey(mallory.privateKey, bob.publicKey)

  const envelope = await encryptJson(aliceKey, { type: 'answer' })
  await assert.rejects(() => decryptJson(malloryKey, envelope))
})

test('identity exposes a shareable raw public key and a private JWK that never travels', async () => {
  const identity = await generateIdentity()
  assert.equal(typeof identity.publicKey, 'string')
  assert.match(identity.publicKey, /^[A-Za-z0-9+/=]+$/)
  assert.equal(identity.privateKey.kty, 'EC')
  assert.equal(identity.privateKey.crv, 'P-256')
  assert.equal(typeof identity.privateKey.d, 'string')
})

test('a malformed envelope is rejected before decryption', async () => {
  const key = await deriveChannelKey('shared-secret')
  await assert.rejects(() => decryptJson(key, { v: 1, iv: 'x' }))
  await assert.rejects(() => decryptJson(key, null))
  assert.equal(isSignalEnvelope({ v: 1, iv: 'a', data: 'b' }), true)
  assert.equal(isSignalEnvelope({ v: 2, iv: 'a', data: 'b' }), false)
  assert.equal(isSignalEnvelope('not-an-object'), false)
})

test('channel keys are deterministic per (secret, info) and separated by info', async () => {
  const a = await deriveChannelKey('secret', 'nexus-presence')
  const b = await deriveChannelKey('secret', 'nexus-presence')
  const c = await deriveChannelKey('secret', 'nexus-call')

  const envelope = await encryptJson(a, { hello: 'world' })
  assert.deepEqual(await decryptJson(b, envelope), { hello: 'world' })
  await assert.rejects(() => decryptJson(c, envelope))
})

test('WebCrypto availability is reported truthfully', () => {
  assert.equal(isSignalCryptoAvailable(), true)
})
