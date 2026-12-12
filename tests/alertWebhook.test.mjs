import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { buildStaleAlert, postAlert } from '../scripts/lib/backup-plan.js'
import {
  buildAlertEmail,
  createAlertWebhookHandler,
  tokenMatches,
} from '../server/alerts/alertWebhookHandler.js'

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(key, value) {
      this.headers[key] = value
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

function request({ method = 'POST', token = 's3cr3t', body = {} } = {}) {
  return { method, query: token === null ? {} : { token }, body }
}

test('buildAlertEmail composes a subject and text from the payload', () => {
  const { subject, text } = buildAlertEmail({
    source: 'nexus-backup',
    severity: 'warning',
    summary: 'no database backup found',
  })
  assert.equal(subject, '[warning] nexus-backup: no database backup found')
  assert.match(text, /no database backup found/)
  assert.match(text, /"source": "nexus-backup"/)
})

test('buildAlertEmail tolerates a missing payload', () => {
  const { subject } = buildAlertEmail()
  assert.match(subject, /warning/)
  assert.match(subject, /nexus/)
})

test('tokenMatches accepts only the exact secret and rejects blanks', () => {
  assert.equal(tokenMatches('abc', 'abc'), true)
  assert.equal(tokenMatches('abc', 'abd'), false)
  assert.equal(tokenMatches('', 'abc'), false)
  assert.equal(tokenMatches('abcd', 'abc'), false)
  assert.equal(tokenMatches('abc', ''), false)
})

test('the handler rejects a non-POST method', async () => {
  const res = mockRes()
  await createAlertWebhookHandler({ env: { ALERT_WEBHOOK_SECRET: 's3cr3t' } })({ method: 'GET' }, res)
  assert.equal(res.statusCode, 405)
  assert.equal(res.headers.Allow, 'POST')
})

test('the handler fails closed when no secret is configured', async () => {
  const res = mockRes()
  await createAlertWebhookHandler({ env: {} })(request(), res)
  assert.equal(res.statusCode, 503)
})

test('the handler rejects a wrong or missing token', async () => {
  const handler = createAlertWebhookHandler({ env: { ALERT_WEBHOOK_SECRET: 's3cr3t' } })
  const wrong = mockRes()
  await handler(request({ token: 'nope' }), wrong)
  assert.equal(wrong.statusCode, 401)
  const missing = mockRes()
  await handler(request({ token: null }), missing)
  assert.equal(missing.statusCode, 401)
})

test('the handler emails the operator and returns 200 for a valid alert', async () => {
  const sent = []
  const handler = createAlertWebhookHandler({
    env: { ALERT_WEBHOOK_SECRET: 's3cr3t', ALERT_EMAIL_TO: 'ops@example.com' },
    emailSender: async (message) => sent.push(message),
  })
  const res = mockRes()
  await handler(request({ body: { source: 'nexus-calling', severity: 'error', summary: '2 failed deliveries' } }), res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body, { delivered: true })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, 'ops@example.com')
  assert.match(sent[0].subject, /nexus-calling/)
  assert.ok(sent[0].idempotencyKey)
})

test('the handler surfaces a delivery failure as 502', async () => {
  const handler = createAlertWebhookHandler({
    env: { ALERT_WEBHOOK_SECRET: 's3cr3t', ALERT_EMAIL_TO: 'ops@example.com' },
    emailSender: async () => {
      throw new Error('resend down')
    },
  })
  const res = mockRes()
  await handler(request(), res)
  assert.equal(res.statusCode, 502)
})

// End-to-end of the wire the alerting scripts actually use: build the exact
// staleness payload, POST it with postAlert, and confirm the endpoint accepts it.
test('the staleness alert POST reaches the endpoint and delivers', async () => {
  const sent = []
  const handler = createAlertWebhookHandler({
    env: { ALERT_WEBHOOK_SECRET: 's3cr3t', ALERT_EMAIL_TO: 'ops@example.com' },
    emailSender: async (message) => sent.push(message),
  })

  const server = http.createServer((req, nodeRes) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', async () => {
      const url = new URL(req.url, 'http://localhost')
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
      let status = 404
      const res = {
        setHeader() {},
        status(code) {
          status = code
          return this
        },
        json(payload) {
          nodeRes.statusCode = status
          nodeRes.setHeader('content-type', 'application/json')
          nodeRes.end(JSON.stringify(payload))
          return this
        },
      }
      await handler({ method: req.method, url: req.url, query: Object.fromEntries(url.searchParams), body }, res)
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const { payload } = buildStaleAlert(null, { maxAgeDays: 7 })
    const delivered = await postAlert(`http://127.0.0.1:${port}/api/alerts/webhook?token=s3cr3t`, payload)
    assert.equal(delivered, true)
    assert.equal(sent.length, 1)
    assert.match(sent[0].subject, /nexus-backup/)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
