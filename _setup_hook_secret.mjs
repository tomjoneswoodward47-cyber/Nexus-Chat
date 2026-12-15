import fs from 'node:fs'
import nacl from 'tweetnacl'
import { decodeBase64, encodeBase64 } from 'tweetnacl-util'

function loadEnv() {
  const raw = fs.readFileSync('.env.local', 'utf8')
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
    if (!m) continue
    let val = m[2]
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1)
    if (process.env[m[1]] === undefined) process.env[m[1]] = val
  }
}
loadEnv()

const vToken = process.env.VERCEL_TOKEN
const projectId = process.env.VERCEL_PROJECT_ID
const teamId = process.env.VERCEL_ORG_ID || process.env.VERCEL_TEAM_ID || ''
const ghToken = process.env.GITHUB_DEPLOY_TOKEN
const repo = process.env.GITHUB_DEPLOY_REPO || 'tomjoneswoodward47-cyber/Nexus-Chat'

// The hook we want to keep (latest created).
const KEEP_HOOK_ID = 'nION3XL40s'
const HOOK_URL = `https://api.vercel.com/v1/integrations/deploy/${projectId}/${KEEP_HOOK_ID}`

// --- 1. Delete extra deploy hooks ---
const vqs = new URLSearchParams()
if (teamId) vqs.set('teamId', teamId)

// Fetch current hooks from the project link (the dedicated list endpoint 404s).
const projRes = await fetch(`https://api.vercel.com/v9/projects/${projectId}?${vqs}`, {
  headers: { Authorization: `Bearer ${vToken}` },
})
const proj = await projRes.json()
const hooks = (proj.link && proj.link.deployHooks) || []
console.log(`found ${hooks.length} deploy hook(s)`)

for (const h of hooks) {
  if (h.id === KEEP_HOOK_ID) {
    console.log(`keep hook ${h.id} (${h.name}, ref=${h.ref})`)
    continue
  }
  const delRes = await fetch(
    `https://api.vercel.com/v1/projects/${projectId}/deploy-hooks/${h.id}?${vqs}`,
    { method: 'DELETE', headers: { Authorization: `Bearer ${vToken}` } },
  )
  console.log(`delete hook ${h.id}: HTTP ${delRes.status}`)
}

// --- 2. Set the GitHub Actions secret VERCEL_DEPLOY_HOOK_URL ---
const [owner, repoName] = repo.split('/')
const apiBase = `https://api.github.com/repos/${owner}/${repoName}`
const ghHeaders = {
  Authorization: `Bearer ${ghToken}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'deploy-gate-setup',
}

// Get the repo public key for sealed-box encryption.
const keyRes = await fetch(`${apiBase}/actions/secrets/public-key`, { headers: ghHeaders })
const keyData = await keyRes.json()
if (!keyRes.ok) {
  console.error('failed to get public key:', keyRes.status, JSON.stringify(keyData).slice(0, 200))
  process.exit(1)
}
const publicKey = decodeBase64(keyData.key)
const keyId = keyData.key_id

// Encrypt the hook URL with libsodium sealed box.
const messageBytes = new TextEncoder().encode(HOOK_URL)
const sealed = nacl.box.before && nacl.box.before.length
  ? null
  : null
const encryptedBytes = nacl.box(messageBytes, null, publicKey)
// tweetnacl's nacl.box requires a nonce + recipient pubkey + sender keypair.
// For sealed box we use nacl.box.open's counterpart via a random ephemeral keypair.
const ephemeral = nacl.box.keyPair()
const nonce = nacl.randomBytes(nacl.box.nonceLength)
const box = nacl.box(messageBytes, nonce, publicKey, ephemeral.secretKey)
const combined = new Uint8Array(ephemeral.publicKey.length + nonce.length + box.length)
combined.set(ephemeral.publicKey, 0)
combined.set(nonce, ephemeral.publicKey.length)
combined.set(box, ephemeral.publicKey.length + nonce.length)
const encryptedValue = encodeBase64(combined)

const putRes = await fetch(`${apiBase}/actions/secrets/VERCEL_DEPLOY_HOOK_URL`, {
  method: 'PUT',
  headers: { ...ghHeaders, 'Content-Type': 'application/json' },
  body: JSON.stringify({ encrypted_value: encryptedValue, key_id: keyId }),
})
const putText = await putRes.text()
console.log(`set secret VERCEL_DEPLOY_HOOK_URL: HTTP ${putRes.status} ${putText.slice(0, 120)}`)
console.log('hook url (not the secret value):', HOOK_URL)
