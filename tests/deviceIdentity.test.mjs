import assert from 'node:assert/strict'
import test from 'node:test'
import { generateDeviceId, getDeviceId } from '../src/lib/deviceIdentity.js'

// Minimal localStorage stand-in so the module can be exercised without a DOM.
function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
    _map: map,
  }
}

test('the device id is stable for one device and persisted once', () => {
  const store = memoryStorage()
  const first = getDeviceId(store)
  const second = getDeviceId(store)
  assert.ok(first.length > 0)
  assert.equal(first, second)
  assert.equal(store.getItem('nexus:device-id:v1'), first)
})

test('the device id survives an account switch because it is not account-scoped', () => {
  const store = memoryStorage()
  const before = getDeviceId(store)

  // Signing in as a different account writes account-scoped keys only; the
  // device key is untouched, so the device is recognized as the same one.
  store.setItem('nexus:app-install-verified:user-a', '1')
  store.setItem('nexus:app-install-verified:user-b', '1')

  assert.equal(getDeviceId(store), before)
  assert.equal(store.getItem('nexus:device-id:v1'), before)
})

test('a fresh device id is generated only when none is stored', () => {
  const store = memoryStorage()
  assert.equal(getDeviceId(store), getDeviceId(store))
  const other = memoryStorage()
  assert.notEqual(getDeviceId(store), getDeviceId(other))
})

test('generateDeviceId returns distinct, non-empty identifiers', () => {
  const a = generateDeviceId()
  const b = generateDeviceId()
  assert.ok(a.length >= 32)
  assert.notEqual(a, b)
})

test('the module degrades gracefully without storage', () => {
  assert.equal(getDeviceId(null), '')
})
