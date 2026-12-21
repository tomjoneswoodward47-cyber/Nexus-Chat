// A stable, device-scoped identity for the installable app.
//
// A person may sign in with several Nexus Chat accounts on the same phone, or
// open the app in more than one session. "Is the app already installed on this
// device?" is a property of the handset, not of the account, so it is keyed on
// one id that survives:
//   * signing out and back in, and switching between accounts;
//   * multiple tabs/sessions; and
//   * a cold start of the native (Capacitor) shell.
//
// Nothing here is transmitted anywhere on its own: the id is generated locally
// and stored per device.

const DEVICE_ID_KEY = 'nexus:device-id:v1'

function pickStorage(storage) {
  if (storage) return storage
  if (typeof window === 'undefined' || !window.localStorage) return null
  return window.localStorage
}

function randomBytes(size) {
  const bytes = new Uint8Array(size)
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes)
    return bytes
  }
  // Last-resort fallback for an environment without WebCrypto. This runs only
  // when no crypto object exists at all, and the result is still device-local.
  for (let i = 0; i < size; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  return bytes
}

// A stable, device-scoped id. `crypto.randomUUID` is preferred because it is
// available in every secure context the app runs in (https, localhost, and the
// Capacitor shell), with a random-bytes fallback for anything else.
export function generateDeviceId() {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID()
  const bytes = randomBytes(16)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// Reads the device id, creating and persisting one on first call. Returns '' only
// when storage is unavailable, so callers can degrade gracefully instead of
// throwing.
export function getDeviceId(storage) {
  const store = pickStorage(storage)
  if (!store) return ''
  try {
    const existing = store.getItem(DEVICE_ID_KEY)
    if (existing) return existing
    const id = generateDeviceId()
    store.setItem(DEVICE_ID_KEY, id)
    return id
  } catch {
    return ''
  }
}
