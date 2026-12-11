import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_THRESHOLD,
  DEFAULT_WINDOW_MINUTES,
  buildAlert,
  buildClientConfig,
  pickDbUrl,
  postAlert,
  resolveThreshold,
  resolveWindowMinutes,
} from '../scripts/call-delivery-alert.mjs'

test('the window defaults to 15 minutes and honours a valid override', () => {
  assert.equal(resolveWindowMinutes({}), DEFAULT_WINDOW_MINUTES)
  assert.equal(resolveWindowMinutes({ CALLING_ALERT_WINDOW_MINUTES: '30' }), 30)
  // A non-positive or unparseable value falls back rather than disabling the run.
  assert.equal(resolveWindowMinutes({ CALLING_ALERT_WINDOW_MINUTES: '0' }), DEFAULT_WINDOW_MINUTES)
  assert.equal(resolveWindowMinutes({ CALLING_ALERT_WINDOW_MINUTES: 'nope' }), DEFAULT_WINDOW_MINUTES)
  // An absurd window is clamped so a typo cannot scan the whole table.
  assert.equal(resolveWindowMinutes({ CALLING_ALERT_WINDOW_MINUTES: '999999' }), 1440)
})

test('the threshold defaults to 1 and ignores invalid input', () => {
  assert.equal(resolveThreshold({}), DEFAULT_THRESHOLD)
  assert.equal(resolveThreshold({ CALLING_ALERT_THRESHOLD: '5' }), 5)
  assert.equal(resolveThreshold({ CALLING_ALERT_THRESHOLD: '-2' }), DEFAULT_THRESHOLD)
})

test('pickDbUrl prefers SUPABASE_DB_URL then the pooler URL', () => {
  assert.equal(pickDbUrl({}), '')
  assert.equal(pickDbUrl({ SUPABASE_POOLER_URL: 'postgres://pooler' }), 'postgres://pooler')
  assert.equal(
    pickDbUrl({ SUPABASE_DB_URL: 'postgres://direct', SUPABASE_POOLER_URL: 'postgres://pooler' }),
    'postgres://direct',
  )
})

test('a managed host encrypts without pinning the chain; localhost does not', () => {
  const remote = buildClientConfig('postgresql://u:p@db.host.supabase.co:5432/postgres?sslmode=require')
  assert.equal(remote.connectionString.includes('sslmode'), false)
  assert.deepEqual(remote.ssl, { rejectUnauthorized: false })

  const verify = buildClientConfig('postgresql://u:p@db.host.supabase.co:5432/postgres?sslmode=verify-full')
  assert.deepEqual(verify.ssl, { rejectUnauthorized: true })

  const local = buildClientConfig('postgresql://u:p@127.0.0.1:5432/postgres')
  assert.equal(local.ssl, undefined)
})

test('no failures below the threshold means no alert fires', () => {
  const { alert, payload } = buildAlert([], { windowMinutes: 15, threshold: 1 })
  assert.equal(alert, false)
  assert.equal(payload.count, 0)
  assert.equal(payload.summary, '0 failed call-notification deliveries in the last 15 min')
  assert.equal(payload.severity, 'error')
  assert.equal(payload.source, 'nexus-calling')
})

test('failures at or above the threshold produce a populated alert', () => {
  const rows = [
    { id: 'd1', call_id: 'c1', user_id: 'u1', platform: 'ios', provider_id: 'apns', http_status: 400, error: 'BadDeviceToken', attempts: 2, created_at: new Date('2026-12-11T10:00:00Z') },
    { id: 'd2', call_id: 'c2', user_id: 'u2', platform: 'android', provider_id: 'fcm', http_status: 500, error: 'Unavailable', attempts: 1, created_at: new Date('2026-12-11T10:01:00Z') },
  ]
  const { alert, payload } = buildAlert(rows, { windowMinutes: 15, threshold: 1, now: Date.parse('2026-12-11T10:05:00Z') })
  assert.equal(alert, true)
  assert.equal(payload.count, 2)
  assert.equal(payload.summary, '2 failed call-notification deliveries in the last 15 min')
  assert.equal(payload.generatedAt, '2026-12-11T10:05:00.000Z')
  assert.equal(payload.deliveries.length, 2)
  assert.equal(payload.deliveries[0].callId, 'c1')
  assert.equal(payload.deliveries[0].at, '2026-12-11T10:00:00.000Z')
  assert.equal(payload.deliveries[1].httpStatus, 500)
  assert.equal(payload.truncated, false)
})

test('the threshold can require several failures before paging', () => {
  const one = buildAlert([{ id: 'd1' }], { windowMinutes: 15, threshold: 3 })
  assert.equal(one.alert, false)
  const three = buildAlert([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { windowMinutes: 15, threshold: 3 })
  assert.equal(three.alert, true)
})

test('the payload is capped and flagged when the failure count is large', () => {
  const rows = Array.from({ length: 60 }, (_, index) => ({ id: `d${index}` }))
  const { payload } = buildAlert(rows, { windowMinutes: 15, threshold: 1 })
  assert.equal(payload.count, 60)
  assert.equal(payload.deliveries.length, 50)
  assert.equal(payload.truncated, true)
})

test('postAlert reports success and failure without throwing', async () => {
  const calls = []
  const okFetch = async (url, init) => {
    calls.push({ url, init })
    return { ok: true }
  }
  assert.equal(await postAlert('https://hooks.example/x', { hello: 'there' }, okFetch), true)
  assert.equal(calls[0].url, 'https://hooks.example/x')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(calls[0].init.body), { hello: 'there' })

  assert.equal(await postAlert('https://hooks.example/x', {}, async () => ({ ok: false })), false)
  assert.equal(await postAlert('https://hooks.example/x', {}, async () => { throw new Error('network') }), false)
})
