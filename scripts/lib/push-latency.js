// Deterministic benchmark model for the incoming-call push relay.
//
// The relay itself (`server/push/dispatch.js`) is transport-agnostic, so we can
// drive it with *simulated* APNs/FCM senders that model a network profile's
// one-way delivery latency, packet loss and stale-token responses. This lets the
// benchmark exercise hundreds of consecutive call cycles on any machine, with no
// real Apple/Google traffic and fully reproducible (seeded) numbers.
//
// Two distinct quantities are reported and must not be confused:
//   - `latency`  — the MODELLED push-provider delivery leg (ms), i.e. how long
//                  the alert takes to reach the device for a given network.
//   - `dispatch` — the MEASURED wall-clock time for our relay to fan one call
//                  out to every device row (the only part this codebase runs).
//
// The model is a published-figure approximation, not a device measurement; the
// on-device acceptance matrix in docs/calling-notifications.md is what proves
// real handset latency.
import { dispatchCallPush } from '../../server/push/dispatch.js'

// Provider-leg latency (ms) and failure rates per network profile. `baseMs` is
// the floor, `jitterMs` the uniform spread on top, so observed latency lies in
// [baseMs, baseMs + jitterMs].
export const NETWORK_PROFILES = {
  wifi: { label: 'Wi-Fi', baseMs: 15, jitterMs: 35, lossRate: 0, unregisteredRate: 0.01 },
  lte: { label: '4G / LTE', baseMs: 40, jitterMs: 80, lossRate: 0.005, unregisteredRate: 0.01 },
  threeg: { label: '3G', baseMs: 180, jitterMs: 620, lossRate: 0.02, unregisteredRate: 0.01 },
  unstable: { label: 'Unstable', baseMs: 250, jitterMs: 900, lossRate: 0.12, unregisteredRate: 0.02 },
}

// mulberry32 — small, fast, well-distributed, and seedable so runs reproduce.
export function createSeededRng(seed = 1) {
  let state = seed >>> 0
  return function rng() {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Linear-interpolated percentile (nearest-rank with fractional weight).
export function percentile(samples, p) {
  if (!samples.length) return 0
  const sorted = [...samples].sort((a, b) => a - b)
  const rank = (p / 100) * (sorted.length - 1)
  const lo = Math.floor(rank)
  const hi = Math.ceil(rank)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo)
}

export function sampleLatency(profile, rng) {
  return Math.round(profile.baseMs + rng() * profile.jitterMs)
}

function mean(samples) {
  return samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0
}

function stats(samples) {
  return {
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
    p99: percentile(samples, 99),
    max: samples.length ? Math.max(...samples) : 0,
    mean: mean(samples),
  }
}

// Simulated APNs/FCM senders. Each call records the modelled latency and outcome
// into `samples`, then returns an outcome shaped exactly like the real senders
// in server/push so dispatchCallPush's bookkeeping is identical.
export function buildProfiledSenders({ profile, rng, samples = [] }) {
  const send = (providerId, goneStatus) => async (subscription) => {
    const latencyMs = sampleLatency(profile, rng)
    let outcome
    if (rng() < profile.lossRate) {
      outcome = { ok: false, status: 503, providerId: null, unregistered: false, error: 'provider-unavailable' }
    } else if (rng() < profile.unregisteredRate) {
      outcome = { ok: false, status: goneStatus, providerId: null, unregistered: true, error: 'unregistered' }
    } else {
      outcome = { ok: true, status: 200, providerId, unregistered: false, error: null }
    }
    samples.push({
      platform: subscription.platform,
      latencyMs,
      ok: outcome.ok,
      unregistered: outcome.unregistered,
    })
    return outcome
  }
  return { apns: send('apns', 410), fcm: send('fcm', 404) }
}

/**
 * Runs `cycles` consecutive incoming-call notifications against a simulated
 * network profile and returns the aggregated metrics.
 *
 * @returns {Promise<object>} summary with counts, success rate and latency stats.
 */
export async function runProfile({
  profileName = 'lte',
  cycles = 120,
  devicesPerCall = 2,
  seed = 20261206,
} = {}) {
  const profile = NETWORK_PROFILES[profileName]
  if (!profile) throw new Error(`Unknown network profile: ${profileName}`)

  const rng = createSeededRng(seed)
  const samples = []
  const senders = buildProfiledSenders({ profile, rng, samples })
  const subscriptions = []
  for (let i = 0; i < devicesPerCall; i += 1) {
    subscriptions.push({ platform: i % 2 === 0 ? 'ios' : 'android', endpoint: `tok-${i}` })
  }

  const dispatchMs = []
  let sent = 0
  let failed = 0
  let queued = 0
  for (let cycle = 0; cycle < cycles; cycle += 1) {
    const call = {
      callId: `cycle-${cycle}`,
      chatId: 'chat-bench',
      fromUserId: 'caller-bench',
      fromName: 'Bench',
      kind: cycle % 3 === 0 ? 'video' : 'voice',
    }
    const start = performance.now()
    // eslint-disable-next-line no-await-in-loop
    const summary = await dispatchCallPush({ call, subscriptions, senders })
    dispatchMs.push(performance.now() - start)
    sent += summary.sent
    failed += summary.failed
    queued += summary.queued
  }

  const attempts = samples.length
  const latencies = samples.map((s) => s.latencyMs)
  return {
    profileName,
    profileLabel: profile.label,
    cycles,
    devicesPerCall,
    attempts,
    sent,
    failed,
    queued,
    successRate: attempts ? sent / attempts : 0,
    latency: stats(latencies),
    dispatch: stats(dispatchMs),
    samples,
  }
}
