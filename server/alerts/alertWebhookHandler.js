// Server endpoint that receives operator alerts and relays them as email.
//
// scripts/backup-staleness.mjs and scripts/call-delivery-alert.mjs POST a single
// vendor-neutral JSON alert and only require a 2xx response. Instead of a
// bespoke integration per paging provider, this endpoint turns that JSON into an
// operator email through the same Resend transport the app already uses, so a
// stale backup or a burst of failed call pushes reaches a human inbox.
//
// The caller is authenticated with a bearer token in the query string, so the
// configured CALLING_ALERT_WEBHOOK_URL / BACKUP_ALERT_WEBHOOK_URL *is* the
// secret and the alerting scripts need no change:
//   POST /api/alerts/webhook?token=<ALERT_WEBHOOK_SECRET>
//
// Env (server-only):
//   ALERT_WEBHOOK_SECRET   token the webhook URL must carry (required)
//   ALERT_EMAIL_TO         recipient; defaults to the verified Resend sender
//   RESEND_API_KEY / RESEND_FROM   reused from the system email transport
//
// Mounted at POST /api/alerts/webhook.

import { timingSafeEqual } from 'node:crypto'
import { sendSystemEmail } from '../systemEmails.js'
import { resolveResendFrom } from '../../supabase/functions/_shared/system-email.js'

const MAX_SUBJECT = 200
const MAX_SUMMARY = 500

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  return res.status(status).json(body)
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string') return JSON.parse(req.body)
  return {}
}

function queryToken(req) {
  if (req.query && typeof req.query.token === 'string') return req.query.token
  try {
    return new URL(req.url, 'http://localhost').searchParams.get('token') || ''
  } catch {
    return ''
  }
}

// Constant-time compare; a missing/blank expected token never matches.
export function tokenMatches(provided, expected) {
  const want = String(expected || '')
  if (!want) return false
  const a = Buffer.from(String(provided || ''))
  const b = Buffer.from(want)
  return a.length === b.length && timingSafeEqual(a, b)
}

// Composes the alert email from the vendor-neutral payload the scripts POST.
export function buildAlertEmail(payload = {}) {
  const source = String(payload.source || 'nexus').slice(0, 80)
  const severity = String(payload.severity || 'warning').slice(0, 40)
  const summary = String(payload.summary || 'Operator alert').slice(0, MAX_SUMMARY)
  const subject = `[${severity}] ${source}: ${summary}`.slice(0, MAX_SUBJECT)
  const text = `${summary}\n\n${JSON.stringify(payload, null, 2)}`
  return { subject, text }
}

export function createAlertWebhookHandler({ emailSender = sendSystemEmail, env = process.env } = {}) {
  return async function alertWebhookHandler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return send(res, 405, { error: 'Method not allowed.' })
    }

    const expected = String(env.ALERT_WEBHOOK_SECRET || '').trim()
    if (!expected) return send(res, 503, { error: 'Alerting is not configured on the server.' })
    if (!tokenMatches(queryToken(req), expected)) return send(res, 401, { error: 'Unauthorized.' })

    let body
    try {
      body = readBody(req)
    } catch {
      return send(res, 400, { error: 'Invalid request body.' })
    }

    const recipient = String(env.ALERT_EMAIL_TO || '').trim() || resolveResendFrom(env.RESEND_FROM)
    const { subject, text } = buildAlertEmail(body)
    // Stable per-alert key so a retried POST does not send a duplicate email.
    const idempotencyKey = `alert:${String(body.source || 'nexus')}:${String(body.generatedAt || Date.now())}`

    try {
      await emailSender({ to: recipient, subject, text, idempotencyKey })
    } catch {
      return send(res, 502, { error: 'Alert delivery failed.' })
    }
    return send(res, 200, { delivered: true })
  }
}

export default createAlertWebhookHandler()
