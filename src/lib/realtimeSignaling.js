// Real-time signaling client for the self-hosted Centrifugo server.
//
// OPT-IN and additive: the app keeps using Supabase Realtime broadcast for the
// live call handshake. When `VITE_REALTIME_URL` is set, this client also joins
// the user's presence + call-inbox channels on Centrifugo so a backgrounded
// device can be reached, presence is visible, and the outbox below guarantees
// signaling messages are delivered once connectivity returns.
//
// Transport is the official open-source `centrifuge` JS SDK (MIT); it is
// imported lazily so the web bundle stays lean and the module is inert in tests.
// Payloads can be E2E-encrypted with signalCrypto before they are published, so
// the relay only ever carries ciphertext.

import { encryptJson, isSignalEnvelope } from './signalCrypto.js'

export function isRealtimeConfigured(env = import.meta.env) {
  return Boolean(String(env?.VITE_REALTIME_URL || '').trim())
}

export const SIGNAL_DELIVERY_EVENT = 'nexus:signal-delivery'

// A bounded, order-preserving delivery queue. Publications made while the socket
// is down (or that a failed send leaves behind) are retried, in order, once the
// connection returns. The oldest entries are dropped only when the queue is
// full, and every state change is reported so the UI/harness can track delivery.
export function createDeliveryQueue({ limit = 200, onChange } = {}) {
  const items = []
  let sent = 0
  let failed = 0
  let dropped = 0
  const stats = () => ({ queued: items.length, sent, failed, dropped })
  const report = () => onChange?.(stats())

  return {
    enqueue(entry) {
      items.push(entry)
      while (items.length > limit) {
        items.shift()
        dropped += 1
      }
      report()
      return stats()
    },
    // Drains the queue in order; stops at the first failure so ordering holds
    // and the remainder is retried later. Returns the send result summary.
    async flush(send) {
      let delivered = 0
      while (items.length) {
        const entry = items[0]
        let ok = false
        try {
          // eslint-disable-next-line no-await-in-loop
          ok = await send(entry)
        } catch {
          ok = false
        }
        if (!ok) {
          failed += 1
          report()
          break
        }
        items.shift()
        delivered += 1
        sent += 1
        report()
      }
      return { delivered, ...stats() }
    },
    size: () => items.length,
    stats,
  }
}

function emitDelivery(stats) {
  if (typeof window === 'undefined') return
  try {
    window.dispatchEvent(new CustomEvent(SIGNAL_DELIVERY_EVENT, { detail: stats }))
  } catch {
    // Delivery stats are diagnostic only.
  }
}

/**
 * @param {object} options
 * @param {string} options.url  Centrifugo WebSocket endpoint (wss://…).
 * @param {(ctx: { channel?: string }) => Promise<{ token: string, subscriptions: Record<string,string> }>} options.fetchTokens
 * @param {() => Promise<any>} [options.centrifugeFactory] Resolves the Centrifuge class; defaults to a dynamic import.
 * @param {(channel: string) => Promise<CryptoKey | null>} [options.keyProvider] Per-channel E2E key (null disables encryption).
 */
export function createRealtimeSignaling({
  url,
  fetchTokens,
  centrifugeFactory = async () => (await import('centrifuge')).Centrifuge,
  keyProvider,
} = {}) {
  const queue = createDeliveryQueue({ onChange: emitDelivery })
  const handlers = new Map() // channel -> Set<fn>
  const channelTokens = new Map() // channel -> token
  const channelKeys = new Map() // channel -> CryptoKey
  const subRefs = new Map() // channel -> subscription
  let client = null
  let state = 'idle'
  let connecting = null

  const setState = (next) => {
    state = next
  }

  function deliver(channel, data) {
    const set = handlers.get(channel)
    if (!set) return
    for (const fn of set) {
      try { fn(data) } catch { /* a consumer error must not break the socket */ }
    }
  }

  async function ensureSubscription(channel) {
    if (!client) return null
    const existing = subRefs.get(channel)
    if (existing) return existing
    const token = channelTokens.get(channel)
    const sub = client.newSubscription(channel, {
      token,
      getToken: async () => (await fetchTokens({ channel })).subscriptions?.[channel],
    })
    sub.on('publication', async (ctx) => {
      let data = ctx?.data
      const key = channelKeys.get(channel)
      if (key && isSignalEnvelope(data)) {
        try { data = await decrypt(data, key) } catch { return }
      }
      deliver(channel, data)
    })
    sub.subscribe()
    subRefs.set(channel, sub)
    return sub
  }

  async function decrypt(envelope, key) {
    const { decryptJson } = await import('./signalCrypto.js')
    return decryptJson(key, envelope)
  }

  // Sends one queued entry through the matching subscription.
  async function sendQueued(entry) {
    const sub = await ensureSubscription(entry.channel)
    if (!sub) return false
    try {
      await sub.publish(entry.payload)
      return true
    } catch {
      return false
    }
  }

  async function start() {
    if (!url || client) return
    connecting = (async () => {
      const Centrifuge = await centrifugeFactory()
      const initial = await fetchTokens({})
      setState('connecting')
      client = new Centrifuge(url, {
        token: initial.token,
        getToken: async () => (await fetchTokens({})).token,
      })
      client.on('connected', async () => {
        setState('connected')
        await queue.flush(sendQueued)
      })
      client.on('disconnected', () => setState('disconnected'))
      client.on('error', () => setState('error'))
      client.connect()
      for (const [channel, token] of Object.entries(initial.subscriptions || {})) {
        channelTokens.set(channel, token)
      }
      // Join any channel a consumer already asked for before the socket existed.
      for (const channel of handlers.keys()) {
        const token = channelTokens.get(channel) || (await fetchTokens({ channel })).subscriptions?.[channel]
        if (token) channelTokens.set(channel, token)
        await ensureSubscription(channel)
      }
    })()
    await connecting
    connecting = null
  }

  // Subscribes to a channel. `key` enables E2E decryption of that channel.
  async function subscribe(channel, handler, { key } = {}) {
    if (!handlers.has(channel)) handlers.set(channel, new Set())
    handlers.get(channel).add(handler)
    if (key) channelKeys.set(channel, key)
    else if (keyProvider) channelKeys.set(channel, await keyProvider(channel))
    if (client) {
      if (!channelTokens.has(channel)) {
        const token = (await fetchTokens({ channel })).subscriptions?.[channel]
        if (token) channelTokens.set(channel, token)
      }
      await ensureSubscription(channel)
    }
    return () => handlers.get(channel)?.delete(handler)
  }

  // Publishes (optionally E2E-encrypting) to a channel. Delivered immediately
  // when connected, otherwise queued and flushed on the next reconnect.
  async function publish(channel, data, { key } = {}) {
    let payload = data
    const channelKey = key || channelKeys.get(channel)
    if (channelKey) payload = await encryptJson(channelKey, data)
    const entry = { channel, payload }
    const sub = client ? await ensureSubscription(channel) : null
    if (sub) {
      try {
        await sub.publish(payload)
        emitDelivery(queue.stats())
        return { delivered: true }
      } catch {
        // fall through to the queue
      }
    }
    queue.enqueue(entry)
    return { delivered: false, queued: true }
  }

  function stop() {
    try { client?.disconnect() } catch { /* ignore */ }
    client = null
    subRefs.clear()
    setState('idle')
  }

  return {
    start,
    stop,
    subscribe,
    publish,
    queue,
    getState: () => state,
    isConnected: () => state === 'connected',
  }
}
