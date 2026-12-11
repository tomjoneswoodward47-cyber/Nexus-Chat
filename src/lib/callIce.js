// WebRTC ICE configuration.
//
// STUN lets two peers discover their public addresses; TURN relays the media
// when both sides sit behind strict or symmetric NATs (common on mobile
// networks), so a TURN server is required for calls to connect "without
// limits". STUN is public and free; TURN credentials come from the operator and
// are read from the build environment:
//
//   VITE_STUN_URL           optional, comma-separated (defaults to Google STUN)
//   VITE_TURN_URL           optional, comma-separated turn:/turns: URLs
//   VITE_TURN_USERNAME      optional TURN username
//   VITE_TURN_CREDENTIAL    optional TURN credential
//
// TURN credentials are visible in the browser by design (that is how WebRTC
// works), issue short-lived credentials where your provider supports them. The
// static VITE_TURN_* values are the fallback; when the signalling server offers
// short-lived credentials (coturn `use-auth-secret`) the client prefers them
// via `applyTurnCredentials`.

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
]

function list(value) {
  return String(value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function serverUrls(server) {
  return Array.isArray(server?.urls) ? server.urls : [server?.urls]
}

function isTurnServer(server) {
  return serverUrls(server).some((url) => typeof url === 'string' && /^turns?:/i.test(url.trim()))
}

export function buildIceServers(env = {}) {
  const stun = list(env.VITE_STUN_URL)
  const iceServers = [{ urls: stun.length ? stun : [...DEFAULT_STUN_URLS] }]

  const turnUrls = list(env.VITE_TURN_URL)
  if (turnUrls.length) {
    const username = String(env.VITE_TURN_USERNAME ?? '').trim()
    const credential = String(env.VITE_TURN_CREDENTIAL ?? '').trim()
    iceServers.push({
      urls: turnUrls,
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    })
  }

  return { iceServers }
}

export const ICE_SERVERS = buildIceServers(import.meta.env || {})

// Replaces the live TURN entry with short-lived credentials issued by the
// signalling server. The array is mutated in place (never reassigned) because
// callTransport captures `ICE_SERVERS` by reference, so the next peer
// connection created for a call uses the freshly issued credentials. Returns
// false for an incomplete credential set, leaving the fallback in place.
export function applyTurnCredentials(credentials, target = ICE_SERVERS) {
  if (!credentials || typeof credentials !== 'object') return false
  if (!Array.isArray(target?.iceServers)) return false
  const urls = list(credentials.urls)
  const username = String(credentials.username ?? '').trim()
  const credential = String(credentials.credential ?? '').trim()
  if (!urls.length || !username || !credential) return false
  const rest = target.iceServers.filter((server) => !isTurnServer(server))
  target.iceServers.splice(0, target.iceServers.length, ...rest, { urls, username, credential })
  return true
}
