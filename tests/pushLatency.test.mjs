import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NETWORK_PROFILES,
  buildProfiledSenders,
  createSeededRng,
  percentile,
  runProfile,
  sampleLatency,
} from '../scripts/lib/push-latency.js'

test('percentile interpolates between the nearest ranks', () => {
  const samples = [1, 2, 3, 4, 5]
  assert.equal(percentile(samples, 0), 1)
  assert.equal(percentile(samples, 50), 3)
  assert.equal(percentile(samples, 100), 5)
  // p90 of 1..5 → rank 3.6 → 4 + 0.6
  assert.ok(Math.abs(percentile(samples, 90) - 4.6) < 1e-9)
  assert.equal(percentile([], 95), 0)
})

test('the seeded rng is reproducible and stays in [0, 1)', () => {
  const a = createSeededRng(42)
  const b = createSeededRng(42)
  for (let i = 0; i < 1000; i += 1) {
    const value = a()
    assert.equal(value, b())
    assert.ok(value >= 0 && value < 1)
  }
})

test('sampleLatency stays within the profile floor and ceiling', () => {
  const profile = NETWORK_PROFILES.lte
  const rng = createSeededRng(1)
  for (let i = 0; i < 1000; i += 1) {
    const value = sampleLatency(profile, rng)
    assert.ok(value >= profile.baseMs && value <= profile.baseMs + profile.jitterMs)
  }
})

test('profiled senders emit the exact outcome shape dispatchCallPush expects', async () => {
  const profile = { baseMs: 10, jitterMs: 0, lossRate: 0, unregisteredRate: 0 }
  const samples = []
  const senders = buildProfiledSenders({ profile, rng: createSeededRng(1), samples })
  const outcome = await senders.apns({ platform: 'ios', endpoint: 'tok' })
  assert.deepEqual(outcome, { ok: true, status: 200, providerId: 'apns', unregistered: false, error: null })
  assert.equal(samples.length, 1)
  assert.equal(samples[0].latencyMs, 10)
})

test('a 120-cycle run accounts for every device row (nothing dropped)', async () => {
  const run = await runProfile({ profileName: 'lte', cycles: 120, devicesPerCall: 3, seed: 5 })
  assert.equal(run.cycles, 120)
  assert.equal(run.attempts, 360)
  assert.equal(run.samples.length, 360)
  assert.equal(run.sent + run.failed + run.queued, run.attempts)
  assert.ok(run.successRate > 0.9 && run.successRate <= 1)
  assert.ok(run.latency.p50 >= NETWORK_PROFILES.lte.baseMs)
  // The relay's own fan-out is a pure in-memory loop, so it is far below 1 s.
  assert.ok(run.dispatch.p95 < 50)
})

test('runs are deterministic for a given seed, and differ across seeds', async () => {
  const first = await runProfile({ profileName: 'threeg', cycles: 120, seed: 7 })
  const second = await runProfile({ profileName: 'threeg', cycles: 120, seed: 7 })
  assert.equal(first.sent, second.sent)
  assert.equal(first.failed, second.failed)
  assert.equal(first.latency.p95, second.latency.p95)

  const other = await runProfile({ profileName: 'threeg', cycles: 120, seed: 8 })
  assert.notEqual(first.latency.p50, other.latency.p50)
})

test('provider loss and stale tokens are recorded as failures, not silently lost', async () => {
  const run = await runProfile({ profileName: 'unstable', cycles: 120, devicesPerCall: 2, seed: 3 })
  assert.ok(run.failed > 0, 'the unstable profile should surface delivery failures')
  assert.ok(run.samples.some((sample) => sample.unregistered), 'stale tokens should appear')
  assert.equal(run.failed + run.sent + run.queued, run.attempts)
})

test('an unknown network profile is rejected', async () => {
  await assert.rejects(() => runProfile({ profileName: 'carrier-pigeon' }), /Unknown network profile/)
})
