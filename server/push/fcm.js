// Firebase Cloud Messaging (FCM) HTTP v1 sender for incoming-call alerts.
//
// A high-priority data message wakes the Android app's FirebaseMessagingService
// even when it is backgrounded or killed; the service then shows the full-screen
// incoming-call notification and/or forwards the payload to the WebView. This
// module builds that message and obtains the short-lived OAuth2 access token
// from a service account, using only node:crypto and fetch.
import { sign as cryptoSign } from 'node:crypto'

export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
export const FCM_HOST = 'https://fcm.googleapis.com'
export const OAUTH_TOKEN_HOST = 'https://oauth2.googleapis.com'

function toBase64url(input) {
  return Buffer.from(input).toString('base64url')
}

// FCM data values must all be strings.
function stringData(data) {
  const out = {}
  for (const [key, value] of Object.entries(data || {})) {
    if (value === undefined || value === null) continue
    out[key] = String(value)
  }
  return out
}

// A high-priority Android data message (so it is delivered while the app is
// backgrounded/killed) with an APNs overlay for the iOS path, so the same
// dispatch code serves both platforms.
export function fcmMessage({ deviceToken, data }) {
  const payload = stringData(data)
  return {
    message: {
      token: deviceToken,
      data: payload,
      android: {
        priority: 'high',
        ttl: '45s',
        collapse_key: `nexus-call-${payload.callId || ''}`,
      },
      apns: {
        headers: { 'apns-priority': '10', 'apns-push-type': 'alert' },
        payload: {
          aps: {
            'interruption-level': 'time-sensitive',
            'mutable-content': 1,
            'content-available': 1,
          },
        },
      },
    },
  }
}

// Exchanges a service-account JWT (RS256) for an OAuth2 access token. The token
// is valid for ~1h; callers should cache it.
export async function createFcmAccessToken({
  clientEmail,
  privateKey,
  now = Date.now(),
  fetchImpl = fetch,
  tokenHost = OAUTH_TOKEN_HOST,
}) {
  if (!clientEmail || !privateKey) {
    throw new Error('FCM client email and private key are required.')
  }
  const issuedAt = Math.floor(now / 1000)
  const header = { alg: 'RS256', typ: 'JWT' }
  const claims = {
    iss: clientEmail,
    scope: FCM_SCOPE,
    aud: `${tokenHost}/token`,
    iat: issuedAt,
    exp: issuedAt + 3600,
  }
  const signingInput = `${toBase64url(JSON.stringify(header))}.${toBase64url(JSON.stringify(claims))}`
  const signature = cryptoSign('RSA-SHA256', Buffer.from(signingInput), privateKey)
  const assertion = `${signingInput}.${toBase64url(signature)}`

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  })
  const response = await fetchImpl(`${tokenHost}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`FCM access token request failed (${response.status}): ${detail.slice(0, 200)}`)
  }
  const json = await response.json()
  if (!json.access_token) throw new Error('FCM access token response did not include an access_token.')
  return { accessToken: json.access_token, expiresIn: Number(json.expires_in || 3600) }
}

function parseFcmError(text) {
  try {
    const parsed = JSON.parse(text)
    return parsed?.error?.message || parsed?.error?.status || String(text || '')
  } catch {
    return String(text || '')
  }
}

export async function sendFcmPush({
  deviceToken,
  data,
  accessToken,
  projectId,
  host = FCM_HOST,
  fetchImpl = fetch,
}) {
  if (!deviceToken) throw new Error('A device token is required to send an FCM push.')
  if (!projectId) throw new Error('The FCM project id is required.')
  const response = await fetchImpl(`${host}/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(fcmMessage({ deviceToken, data })),
  })
  const text = await response.text().catch(() => '')
  let providerId = null
  if (response.ok) {
    try { providerId = JSON.parse(text)?.name || null } catch { providerId = null }
  }
  return {
    ok: response.ok,
    status: response.status,
    providerId,
    // 404 UNREGISTERED / 400 INVALID_ARGUMENT both mean the token is stale.
    unregistered: response.status === 404,
    error: response.ok ? null : parseFcmError(text),
  }
}
