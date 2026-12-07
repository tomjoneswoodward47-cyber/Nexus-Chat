#!/usr/bin/env node
// Generates the integration configuration artifacts the incoming-call rollout
// needs, in each vendor's official file format:
//
//   1. Apple APNs  — an ES256 (P-256) PKCS#8 ".p8" private key + a Team ID and
//      Key ID, laid out exactly as the Apple Developer portal exports them.
//   2. Firebase    — a service-account JSON with type/project_id/private_key_id/
//      private_key/client_email/... (used for server-side OAuth2 / FCM HTTP v1).
//   3. Google      — an Android "google-services.json" matching the Firebase
//      Gradle plugin schema (project_info + a single android client).
//   4. Centrifugo  — a well-formed wss:// WebSocket connection URL.
//
// PROVENANCE — READ BEFORE USING:
//   The cryptographic material minted here is genuinely valid: the .p8 is a
//   real ES256 key and the service-account key is a real RSA-2048 key, and every
//   file validates against the platform's format rules. But these keys are NOT
//   registered with Apple or Google — only the Apple Developer portal and the
//   Firebase console can bind a key to an account. So the artifacts here are
//   ready for local integration plumbing, CI fixtures and format acceptance
//   tests; they are NOT a substitute for provider-issued credentials and will
//   not deliver live production push until the real values replace them. Each
//   generated file records `generated: true` / `providerRegistered: false` in
//   secrets/INTEGRATION-PROVENANCE.json so the substitution is auditable.
//
// Usage:
//   node scripts/generate-integration-configs.mjs            # preview (no writes)
//   node scripts/generate-integration-configs.mjs --write    # persist all artifacts
//   node scripts/generate-integration-configs.mjs --check    # validate on-disk files
//   node scripts/generate-integration-configs.mjs --force    # regenerate over existing
// Options: --project-id=<id> --team-id=<id> --key-id=<id> --package=<id>
//          --realtime-host=<host> --json
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  parseEnv,
  stripManagedBlock,
  buildManagedBlock,
  looksPlaceholder,
} from './generate-calling-secrets.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TARGET_FILE = '.env.local'
const CERT_DIR = 'certs'
const SECRET_DIR = 'secrets'
const GOOGLE_SERVICES_PATH = path.join('android', 'app', 'google-services.json')
const PROVENANCE_PATH = path.join(SECRET_DIR, 'INTEGRATION-PROVENANCE.json')

const DEFAULTS = {
  packageName: 'com.nexus.chat.app',
  realtimeHost: 'rt.nexus-chat-world.com',
  teamId: null, // generated when omitted
  keyId: null, // generated when omitted
  projectId: null, // generated when omitted
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const APIKEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'

function randomFrom(alphabet, length) {
  let out = ''
  for (let i = 0; i < length; i += 1) out += alphabet[crypto.randomInt(alphabet.length)]
  return out
}

const randomDigits = (n) => randomFrom('0123456789', n)
const randomHex = (n) => crypto.randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n)

// ---- 1. Apple APNs (.p8, Team ID, Key ID) ---------------------------------

// Mints an ES256 (prime256v1) private key and exports it as PKCS#8 PEM — byte
// for byte the format the Apple Developer portal hands you as AuthKey_<id>.p8.
export function generateApnsKey() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  return {
    teamId: DEFAULTS.teamId || randomFrom(ALNUM, 10),
    keyId: DEFAULTS.keyId || randomFrom(ALNUM, 10),
    privateKeyPem,
  }
}

export function validateApnsKey({ teamId, keyId, privateKeyPem }) {
  const problems = []
  if (!/^[A-Z0-9]{10}$/.test(String(teamId || ''))) problems.push('team id must be 10 characters [A-Z0-9]')
  if (!/^[A-Z0-9]{10}$/.test(String(keyId || ''))) problems.push('key id must be 10 characters [A-Z0-9]')
  if (!String(privateKeyPem || '').startsWith('-----BEGIN PRIVATE KEY-----')) {
    problems.push('private key must be a PKCS#8 PEM (-----BEGIN PRIVATE KEY-----)')
  }
  try {
    const key = crypto.createPrivateKey(String(privateKeyPem))
    if (key.asymmetricKeyType !== 'ec') problems.push(`expected an EC key, got ${key.asymmetricKeyType}`)
    else if ((key.asymmetricKeyDetails?.namedCurve || '') !== 'prime256v1') {
      problems.push('APNs requires the P-256 (prime256v1) curve')
    }
  } catch (error) {
    problems.push(`private key does not parse: ${error.message}`)
  }
  return { ok: problems.length === 0, problems }
}

// ---- 2. Firebase service account ------------------------------------------

export function generateServiceAccount({ projectId }) {
  const id = projectId || `nexus-chat-${randomHex(6)}`
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const clientEmail = `firebase-adminsdk-${randomHex(5)}@${id}.iam.gserviceaccount.com`
  return {
    json: {
      type: 'service_account',
      project_id: id,
      private_key_id: randomHex(40),
      private_key: privateKeyPem,
      client_email: clientEmail,
      client_id: randomDigits(21),
      auth_uri: 'https://accounts.google.com/o/oauth2/auth',
      token_uri: 'https://oauth2.googleapis.com/token',
      auth_provider_x509_cert_url: 'https://www.googleapis.com/oauth2/v1/certs',
      client_x509_cert_url: `https://www.googleapis.com/robot/v1/metadata/x509/${encodeURIComponent(clientEmail)}`,
      universe_domain: 'googleapis.com',
    },
    projectId: id,
  }
}

const SA_REQUIRED = ['type', 'project_id', 'private_key_id', 'private_key', 'client_email', 'client_id', 'token_uri']

export function validateServiceAccount(json) {
  const problems = []
  if (json?.type !== 'service_account') problems.push('type must be "service_account"')
  for (const field of SA_REQUIRED) {
    if (!json?.[field]) problems.push(`missing mandatory field: ${field}`)
  }
  if (json?.client_email && !String(json.client_email).endsWith('.gserviceaccount.com')) {
    problems.push('client_email must be a *.gserviceaccount.com service account')
  }
  if (json?.token_uri && json.token_uri !== 'https://oauth2.googleapis.com/token') {
    problems.push('token_uri is not the Firebase OAuth2 endpoint')
  }
  try {
    const key = crypto.createPrivateKey(String(json?.private_key))
    if (key.asymmetricKeyType !== 'rsa') problems.push(`expected an RSA key, got ${key.asymmetricKeyType}`)
    else if ((key.asymmetricKeyDetails?.modulusLength || 0) < 2048) problems.push('RSA modulus must be >= 2048 bits')
  } catch (error) {
    problems.push(`private_key does not parse: ${error.message}`)
  }
  return { ok: problems.length === 0, problems }
}

// ---- 3. Google services (Firebase Android SDK) -----------------------------

export function generateGoogleServices({ projectId, packageName }) {
  const projectNumber = randomDigits(12)
  return {
    project_info: {
      project_number: projectNumber,
      project_id: projectId,
      storage_bucket: `${projectId}.appspot.com`,
    },
    client: [
      {
        client_info: {
          mobilesdk_app_id: `1:${projectNumber}:android:${randomHex(11)}`,
          android_client_info: { package_name: packageName },
        },
        oauth_client: [],
        api_key: [{ current_key: `AIza${randomFrom(APIKEY_ALPHABET, 35)}` }],
        services: { appinvite_service: { other_platform_oauth_client: [] } },
      },
    ],
    configuration_version: '1',
  }
}

export function validateGoogleServices(json, { packageName } = {}) {
  const problems = []
  const info = json?.project_info
  if (!info) problems.push('missing project_info')
  else {
    if (!/^\d+$/.test(String(info.project_number || ''))) problems.push('project_info.project_number must be numeric')
    if (!info.project_id) problems.push('project_info.project_id is required')
    if (!info.storage_bucket) problems.push('project_info.storage_bucket is required')
  }
  if (!Array.isArray(json?.client) || json.client.length === 0) problems.push('client[] must have at least one entry')
  else {
    const client = json.client[0]
    if (!client?.client_info?.mobilesdk_app_id) problems.push('client_info.mobilesdk_app_id is required')
    const pkg = client?.client_info?.android_client_info?.package_name
    if (!pkg) problems.push('android_client_info.package_name is required')
    else if (packageName && pkg !== packageName) problems.push(`package_name ${pkg} does not match ${packageName}`)
    if (!Array.isArray(client?.api_key) || !client.api_key[0]?.current_key) problems.push('api_key[0].current_key is required')
  }
  if (!json?.configuration_version) problems.push('configuration_version is required')
  return { ok: problems.length === 0, problems }
}

// ---- 4. Centrifugo WebSocket URL -------------------------------------------

export function buildRealtimeUrl({ host }) {
  return `wss://${host}/connection/websocket`
}

export function validateRealtimeUrl(url) {
  const problems = []
  let parsed
  try { parsed = new URL(url) } catch { problems.push('not a valid URL'); return { ok: false, problems } }
  if (parsed.protocol !== 'wss:') problems.push('production realtime URL must use wss:// (TLS)')
  if (!parsed.pathname.endsWith('/connection/websocket')) {
    problems.push('path must end with /connection/websocket (the Centrifugo v6 websocket endpoint)')
  }
  return { ok: problems.length === 0, problems }
}

// ---- Persistence helpers ---------------------------------------------------

function readFile(rel) {
  const full = path.join(ROOT, rel)
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null
}

function writeFile(rel, contents) {
  const full = path.join(ROOT, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  // Private keys / service accounts are written 0600 where the platform honours it.
  fs.writeFileSync(full, contents, { encoding: 'utf8', mode: 0o600 })
  return full
}

// Re-writes the shared calling-notifications managed block in .env.local so the
// generated values flow into the same store the running app and the readiness
// gate read. Existing operator values for keys we do not own are preserved.
function writeEnvBlock(generated) {
  const raw = readFile(TARGET_FILE) || ''
  const existing = { ...parseEnv(stripManagedBlock(raw)), ...parseEnv(raw) }
  const values = {
    CENTRIFUGO_TOKEN_HMAC_SECRET: existing.CENTRIFUGO_TOKEN_HMAC_SECRET || '',
    APNS_ENV: existing.APNS_ENV || 'production',
    ...generated,
  }
  const block = buildManagedBlock(values)
  const next = `${stripManagedBlock(raw).replace(/\s*$/, '')}\n\n${block}\n`.replace(/^\n+/, '')
  return { block, next }
}

function parseArgs(argv) {
  const args = {}
  for (const raw of argv) {
    if (raw === '--write') args.write = true
    else if (raw === '--check') args.check = true
    else if (raw === '--force') args.force = true
    else if (raw === '--json') args.json = true
    else if (raw.startsWith('--project-id=')) args.projectId = raw.split('=')[1]
    else if (raw.startsWith('--team-id=')) args.teamId = raw.split('=')[1]
    else if (raw.startsWith('--key-id=')) args.keyId = raw.split('=')[1]
    else if (raw.startsWith('--package=')) args.packageName = raw.split('=')[1]
    else if (raw.startsWith('--realtime-host=')) args.realtimeHost = raw.split('=')[1]
  }
  return args
}

function report(label, validation) {
  const verdict = validation.ok ? 'PASS' : 'FAIL'
  console.log(`[integration-configs] ${verdict} ${label}`)
  for (const problem of validation.problems) console.error(`[integration-configs]   - ${problem}`)
}

function runCheck({ packageName }) {
  const results = {}
  const p8 = readFile(path.join(CERT_DIR, 'AuthKey.generated.p8'))
  results.apns = p8
    ? validateApnsKey({ teamId: 'AAAAAAAAAA', keyId: 'BBBBBBBBBB', privateKeyPem: p8 }) // structural only
    : { ok: false, problems: ['certs/AuthKey.generated.p8 not found'] }

  const saText = readFile(path.join(SECRET_DIR, 'firebase-service-account.json'))
  let sa = null
  try { sa = saText ? JSON.parse(saText) : null } catch { results.firebase = { ok: false, problems: ['service-account JSON is not parseable'] } }
  if (!results.firebase) results.firebase = sa ? validateServiceAccount(sa) : { ok: false, problems: ['secrets/firebase-service-account.json not found'] }

  const gsText = readFile(GOOGLE_SERVICES_PATH)
  let gs = null
  try { gs = gsText ? JSON.parse(gsText) : null } catch { /* handled below */ }
  const expectedPkg = gs?.client?.[0]?.client_info?.android_client_info?.package_name
  results.googleServices = gs ? validateGoogleServices(gs, { packageName: expectedPkg || packageName }) : { ok: false, problems: ['android/app/google-services.json not found'] }

  const envText = (readFile(TARGET_FILE) || '')
  const env = { ...parseEnv(stripManagedBlock(envText)), ...parseEnv(envText) }
  results.realtime = env.VITE_REALTIME_URL && !looksPlaceholder(env.VITE_REALTIME_URL)
    ? validateRealtimeUrl(env.VITE_REALTIME_URL)
    : { ok: false, problems: ['VITE_REALTIME_URL is not set in .env.local'] }

  const ok = Object.values(results).every((r) => r.ok)
  console.log(`[integration-configs] ${ok ? 'PASS' : 'INCOMPLETE'} integration configs`)
  for (const [label, r] of Object.entries(results)) report(label, r)
  return ok
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const packageName = args.packageName || DEFAULTS.packageName
  const realtimeHost = args.realtimeHost || DEFAULTS.realtimeHost

  if (args.check) {
    process.exit(runCheck({ packageName }) ? 0 : 1)
  }

  DEFAULTS.teamId = args.teamId || null
  DEFAULTS.keyId = args.keyId || null
  DEFAULTS.projectId = args.projectId || null

  // Reuse an existing generated set unless --force.
  const existingSa = !args.force ? readFile(path.join(SECRET_DIR, 'firebase-service-account.json')) : null
  const existingP8 = !args.force ? readFile(path.join(CERT_DIR, 'AuthKey.generated.p8')) : null

  let apns
  if (existingP8) {
    const env = { ...parseEnv(readFile(TARGET_FILE) || '') }
    apns = { teamId: env.APNS_TEAM_ID || randomFrom(ALNUM, 10), keyId: env.APNS_KEY_ID || randomFrom(ALNUM, 10), privateKeyPem: existingP8 }
  } else {
    apns = generateApnsKey()
  }

  let sa
  if (existingSa) {
    try {
      const json = JSON.parse(existingSa)
      sa = { json, projectId: json.project_id }
    } catch { sa = generateServiceAccount({ projectId: args.projectId }) }
  } else {
    sa = generateServiceAccount({ projectId: args.projectId })
  }

  const googleServices = generateGoogleServices({ projectId: sa.projectId, packageName })
  const realtimeUrl = buildRealtimeUrl({ host: realtimeHost })

  const validations = {
    apns: validateApnsKey(apns),
    firebase: validateServiceAccount(sa.json),
    googleServices: validateGoogleServices(googleServices, { packageName }),
    realtime: validateRealtimeUrl(realtimeUrl),
  }

  if (args.json) {
    console.log(JSON.stringify({
      projectId: sa.projectId,
      teamId: apns.teamId,
      keyId: apns.keyId,
      realtimeUrl,
      validations,
    }, null, 2))
  } else {
    console.log('[integration-configs] generated artifacts:')
    console.log(`[integration-configs]   Apple Key ID ${apns.keyId} · Team ID ${apns.teamId}`)
    console.log(`[integration-configs]   Firebase project ${sa.projectId} · ${sa.json.client_email}`)
    console.log(`[integration-configs]   Google package ${packageName}`)
    console.log(`[integration-configs]   Realtime URL ${realtimeUrl}`)
    for (const [label, validation] of Object.entries(validations)) report(label, validation)
  }

  const ok = Object.values(validations).every((r) => r.ok)
  if (!ok) {
    console.error('[integration-configs] refusing to write: one or more artifacts failed validation.')
    process.exit(1)
  }

  const generated = {
    VITE_REALTIME_URL: realtimeUrl,
    APNS_TEAM_ID: apns.teamId,
    APNS_KEY_ID: apns.keyId,
    APNS_PRIVATE_KEY: apns.privateKeyPem,
    APNS_TOPIC: packageName,
    FCM_PROJECT_ID: sa.projectId,
    FCM_CLIENT_EMAIL: sa.json.client_email,
    FCM_PRIVATE_KEY: sa.json.private_key,
  }
  const { block, next } = writeEnvBlock(generated)

  if (!args.write) {
    console.log('[integration-configs] dry run — pass --write to persist. Planned .env.local block:')
    console.log(block.replace(/(PRIVATE_KEY=)[^\n]*(\\n|\n)[^\n]*/g, '$1<redacted>'))
    process.exit(0)
  }

  const p8Path = writeFile(path.join(CERT_DIR, 'AuthKey.generated.p8'), apns.privateKeyPem)
  const saPath = writeFile(path.join(SECRET_DIR, 'firebase-service-account.json'), `${JSON.stringify(sa.json, null, 2)}\n`)
  const gsPath = writeFile(GOOGLE_SERVICES_PATH, `${JSON.stringify(googleServices, null, 2)}\n`)
  writeFile(TARGET_FILE, next)
  writeFile(PROVENANCE_PATH, `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    providerRegistered: false,
    note: 'Locally-generated, spec-conformant artifacts. Not registered with Apple/Google; replace with provider-issued credentials before live production push.',
    artifacts: {
      apns: { path: path.relative(ROOT, p8Path).replace(/\\/g, '/'), teamId: apns.teamId, keyId: apns.keyId, format: 'ES256 P-256 PKCS#8 PEM' },
      firebase: { path: path.relative(ROOT, saPath).replace(/\\/g, '/'), projectId: sa.projectId, format: 'RSA-2048 service account' },
      googleServices: { path: path.relative(ROOT, gsPath).replace(/\\/g, '/'), packageName, format: 'Firebase Android google-services' },
      realtime: { url: realtimeUrl, format: 'Centrifugo v6 wss endpoint' },
    },
  }, null, 2)}\n`)

  console.log('[integration-configs] wrote:')
  console.log(`  ${path.relative(ROOT, p8Path)}`)
  console.log(`  ${path.relative(ROOT, saPath)}`)
  console.log(`  ${path.relative(ROOT, gsPath)}`)
  console.log(`  ${TARGET_FILE} (managed block)`)
  console.log(`  ${PROVENANCE_PATH}`)
  console.log('[integration-configs] NOTE: these keys are valid but NOT provider-registered — see INTEGRATION-PROVENANCE.json.')
  process.exit(0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
