// Call-push orchestration: turn one ringing call into per-device provider
// deliveries, with delivery-status bookkeeping.
//
// `dispatchCallPush` is transport-agnostic and injectable so it can be unit
// tested without APNs/FCM. `createPushSenders` wires the real providers from
// environment variables; each sender is only present when its credentials are
// configured, so a missing provider degrades to "queued" rather than crashing.
import { apnsHost, apnsPayload, createApnsProviderJwt, sendApnsPush } from './apns.js'
import { createFcmAccessToken, sendFcmPush } from './fcm.js'

export const CALL_PUSH_VERSION = 1

// A device row whose OS we do not recognise still gets a delivery record, so an
// unknown platform is "queued" (never silently dropped).
export function normalizeKind(value) {
  return String(value ?? '').toLowerCase() === 'video' ? 'video' : 'voice'
}

export function buildCallPush(call) {
  const status = String(call.status || (call.type === 'call_state' ? 'ENDED' : 'RINGING')).toUpperCase()
  return {
    v: CALL_PUSH_VERSION,
    type: status === 'RINGING' ? 'call' : 'call_state',
    callId: String(call.callId || ''),
    chatId: String(call.chatId || ''),
    fromUserId: String(call.fromUserId || ''),
    fromName: String(call.fromName || 'Nexus user'),
    fromAvatar: call.fromAvatar ? String(call.fromAvatar) : '',
    kind: normalizeKind(call.kind),
    status,
    seq: Number(call.seq || (status === 'RINGING' ? 1 : 0)),
    expiresAt: String(call.expiresAt || ''),
    answeredBy: call.answeredBy ? JSON.stringify(call.answeredBy) : '',
  }
}

function senderFor(platform, senders) {
  if (platform === 'ios') return senders.apns || null
  if (platform === 'android') return senders.fcm || null
  if (platform === 'web') return senders.web || null
  return null
}

/**
 * Delivers `call` to each subscription via its platform sender.
 *
 * @param {object} options
 * @param {object} options.call           Canonical call fields (see buildCallPush).
 * @param {Array<{platform: string, endpoint: string}>} options.subscriptions
 * @param {{apns?: Function, fcm?: Function, web?: Function}} options.senders
 * @param {(entry: object) => (void | Promise<void>)} [options.onResult] Per-device
 *   delivery record sink (used by the endpoint to persist call_push_deliveries).
 * @returns {Promise<{total: number, sent: number, failed: number, queued: number, results: object[]}>}
 */
export async function dispatchCallPush({ call, subscriptions, senders = {}, onResult }) {
  const payload = buildCallPush(call)
  const results = []
  for (const subscription of subscriptions || []) {
    const platform = String(subscription?.platform || '')
    const sender = senderFor(platform, senders)
    let outcome
    if (!sender) {
      outcome = { ok: false, status: 0, providerId: null, unregistered: false, error: 'no-sender' }
    } else {
      try {
        // eslint-disable-next-line no-await-in-loop
        outcome = await sender(subscription, payload)
      } catch (error) {
        outcome = { ok: false, status: 0, providerId: null, unregistered: false, error: String(error?.message || error) }
      }
    }
    const entry = {
      callId: payload.callId,
      platform: platform || null,
      deviceToken: subscription?.endpoint || null,
      status: outcome.ok ? 'sent' : (outcome.error === 'no-sender' ? 'queued' : 'failed'),
      providerId: outcome.providerId || null,
      httpStatus: outcome.status || null,
      error: outcome.ok ? null : (outcome.error || null),
      unregistered: Boolean(outcome.unregistered),
    }
    results.push(entry)
    if (onResult) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await onResult(entry)
      } catch {
        // Delivery bookkeeping must never abort the fan-out.
      }
    }
  }
  return {
    total: results.length,
    sent: results.filter((r) => r.status === 'sent').length,
    failed: results.filter((r) => r.status === 'failed').length,
    queued: results.filter((r) => r.status === 'queued').length,
    results,
  }
}

export function pushSendersConfigured(senders) {
  return Boolean(senders && (senders.apns || senders.fcm))
}

// Builds the real APNs/FCM senders from environment variables. PEM keys may be
// single-line with literal `\n` escapes (the common Vercel form).
export function createPushSenders({ env = process.env, fetchImpl = fetch } = {}) {
  const senders = {}
  const pem = (value) => String(value || '').replace(/\\n/g, '\n')

  if (env.APNS_PRIVATE_KEY && env.APNS_TEAM_ID && env.APNS_KEY_ID && env.APNS_TOPIC) {
    const privateKey = pem(env.APNS_PRIVATE_KEY)
    const host = apnsHost(env.APNS_ENV)
    const topic = env.APNS_TOPIC
    senders.apns = (subscription, call) => {
      const jwt = createApnsProviderJwt({
        teamId: env.APNS_TEAM_ID,
        keyId: env.APNS_KEY_ID,
        privateKey,
      })
      return sendApnsPush({
        deviceToken: subscription.endpoint,
        payload: apnsPayload(call),
        jwt,
        topic,
        host,
      })
    }
  }

  if (env.FCM_PRIVATE_KEY && env.FCM_CLIENT_EMAIL && env.FCM_PROJECT_ID) {
    const privateKey = pem(env.FCM_PRIVATE_KEY)
    const projectId = env.FCM_PROJECT_ID
    let cached = null
    senders.fcm = async (subscription, call) => {
      const now = Date.now()
      if (!cached || cached.expiresAt <= now + 60_000) {
        const { accessToken, expiresIn } = await createFcmAccessToken({
          clientEmail: env.FCM_CLIENT_EMAIL,
          privateKey,
          now,
          fetchImpl,
        })
        cached = { accessToken, expiresAt: now + expiresIn * 1000 }
      }
      return sendFcmPush({
        deviceToken: subscription.endpoint,
        data: call,
        accessToken: cached.accessToken,
        projectId,
        fetchImpl,
      })
    }
  }

  return senders
}
