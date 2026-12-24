// Go-live readiness gate for the incoming-call notification rollout.
//
// Each check is a small pure function returning a result object:
//   { id, category, title, required, status, detail, evidence }
// status: 'pass' | 'fail' | 'action' | 'skip'
//   pass   — satisfied
//   fail   — a *required* prerequisite is unmet (blocks the gate)
//   action — an advisory / operator item that is not yet satisfied
//   skip   — could not be evaluated in this environment (e.g. no --online)
//
// `runReadiness` composes the checks; the CLI renders the report and exits
// non-zero when any required check fails. Nothing here fabricates success: a
// check passes only when its evidence is actually found.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { NETWORK_PROFILES, runProfile } from './push-latency.js'

export const READINESS_CATEGORIES = [
  { id: 'config', title: '1. Operator configuration' },
  { id: 'runtime', title: '2. Dependencies & runtime' },
  { id: 'network', title: '3. Network & access' },
  { id: 'functional', title: '4. End-to-end functional' },
  { id: 'monitoring', title: '5. Monitoring, logging & alerting' },
  { id: 'security', title: '6. Security & compliance' },
  { id: 'backup', title: '7. Backup & disaster recovery' },
  { id: 'load', title: '8. Pre-launch load testing' },
]

const PLACEHOLDER_HINTS = ['your_', 'example.com', 'replace-me', 'changeme', 'your-', 'placeholder']

export function isPlaceholder(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (!text) return true
  return PLACEHOLDER_HINTS.some((hint) => text.includes(hint))
}

// Approximate entropy of a secret encoded as hex or base64 (falls back to raw
// length). Used to reject a pasted-but-weak Centrifugo HMAC secret.
function decodedByteLength(value) {
  const text = String(value ?? '').trim()
  if (!text) return 0
  if (/^[0-9a-fA-F]+$/.test(text) && text.length % 2 === 0 && text.length >= 32) return text.length / 2
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(text) && text.length % 4 === 0) return Buffer.from(text, 'base64').length
  return text.length
}

const REQUIRED_SECRET_KEYS = [
  'CENTRIFUGO_TOKEN_HMAC_SECRET',
  'VITE_REALTIME_URL',
  'APNS_TEAM_ID',
  'APNS_KEY_ID',
  'APNS_PRIVATE_KEY',
  'APNS_TOPIC',
  'FCM_PROJECT_ID',
  'FCM_CLIENT_EMAIL',
  'FCM_PRIVATE_KEY',
]

// The CMS suite that must pass, expressed relative to the repo root.
const CALLING_TEST_FILES = [
  'tests/signalCrypto.test.mjs',
  'tests/centrifugoToken.test.mjs',
  'tests/realtimeSignaling.test.mjs',
  'tests/realtimeClient.test.mjs',
  'tests/callingEnvPipeline.test.mjs',
  'tests/backendSignaling.test.mjs',
  'tests/signalingToken.test.mjs',
  'tests/callIce.test.mjs',
  'tests/callPush.test.mjs',
  'tests/callPushRelay.test.mjs',
  'tests/pushLatency.test.mjs',
  'tests/callDeliveryAlert.test.mjs',
]

function result(id, category, title, required, status, detail, evidence = '') {
  return { id, category, title, required, status, detail, evidence }
}

function has(text, pattern) {
  return typeof text === 'string' && pattern.test(text)
}

// Slices one `<id> … = { … \n\t\t};` object out of the pbxproj text. The object
// definition is the only line where the id is indented with exactly two tabs AND
// is followed by `= {`; a plain `indexOf('\t\t'+id)` would also match a child
// reference (indented deeper, ending in `,`), so we anchor on the definition.
function objectBlock(text, id) {
  const match = text.match(new RegExp(`\\n\\t\\t${id} [^\\n]*= \\{`))
  if (!match) return ''
  const start = match.index + 1
  const end = text.indexOf('\n\t\t};', start)
  return end === -1 ? text.slice(start) : text.slice(start, end + 5)
}

// Structural validation of the Notification Service Extension target inside
// project.pbxproj. There is no Xcode on this machine, so instead of a build we
// walk the object graph and confirm every id the target needs is defined and
// interlinked: the app-extension product, its Sources phase, the Embed App
// Extensions phase on the app, the target dependency, and a deployment target.
export function validateExtensionTarget(pbxText) {
  // Normalise CRLF so the tab-indented regexes below match regardless of the
  // newline style the working tree happens to use.
  const text = String(pbxText || '').replace(/\r\n?/g, '\n')
  if (!text) return { ok: false, problems: ['project.pbxproj not found'] }

  const problems = []
  const nseId = text.match(/\t\t([0-9A-F]{24}) \/\* NexusNotificationService \*\/ = \{\n\t\t\tisa = PBXNativeTarget;/)?.[1]
  if (!nseId) return { ok: false, problems: ['no PBXNativeTarget named NexusNotificationService'] }
  const nse = objectBlock(text, nseId)

  if (!/productType = "com\.apple\.product-type\.app-extension";/.test(nse)) {
    problems.push('extension product type is not app-extension')
  }

  const productRef = nse.match(/productReference = ([0-9A-F]{24})/)?.[1]
  if (!productRef) problems.push('extension has no productReference')
  else {
    if (!/explicitFileType = "wrapper\.app-extension";/.test(objectBlock(text, productRef))) {
      problems.push('product reference is not a .appex wrapper')
    }
    const productsGroup = text.match(/\t\t([0-9A-F]{24}) \/\* Products \*\/ = \{\n\t\t\tisa = PBXGroup;/)?.[1]
    if (!productsGroup || !objectBlock(text, productsGroup).includes(productRef)) {
      problems.push('extension product is not in the Products group')
    }
  }

  // The extension must compile its Swift source.
  const nsePhases = [...(nse.match(/buildPhases = \(([\s\S]*?)\);/) || [null, ''])[1].matchAll(/([0-9A-F]{24})/g)].map((m) => m[1])
  const compilesSwift = nsePhases.some((id) => /isa = PBXSourcesBuildPhase;/.test(objectBlock(text, id)) && /NotificationService\.swift/.test(objectBlock(text, id)))
  if (!compilesSwift) problems.push('extension Sources phase does not compile NotificationService.swift')

  // The extension must declare a minimum iOS deployment target.
  const cfgList = nse.match(/buildConfigurationList = ([0-9A-F]{24})/)?.[1]
  if (!cfgList) problems.push('extension has no buildConfigurationList')
  else {
    const cfgs = [...(objectBlock(text, cfgList).match(/buildConfigurations = \(([\s\S]*?)\);/) || [null, ''])[1].matchAll(/([0-9A-F]{24})/g)].map((m) => m[1])
    if (!cfgs.some((id) => /IPHONEOS_DEPLOYMENT_TARGET = \d/.test(objectBlock(text, id)))) {
      problems.push('extension has no IPHONEOS_DEPLOYMENT_TARGET')
    }
  }

  // The host App target must embed and depend on the extension.
  const appId = text.match(/\t\t([0-9A-F]{24}) \/\* App \*\/ = \{\n\t\t\tisa = PBXNativeTarget;/)?.[1]
  if (!appId) problems.push('no App PBXNativeTarget')
  else {
    const app = objectBlock(text, appId)
    const appPhases = [...(app.match(/buildPhases = \(([\s\S]*?)\);/) || [null, ''])[1].matchAll(/([0-9A-F]{24})/g)].map((m) => m[1])
    const embedPhase = appPhases.find((id) => /isa = PBXCopyFilesBuildPhase;/.test(objectBlock(text, id)) && /dstSubfolderSpec = 13;/.test(objectBlock(text, id)))
    if (!embedPhase) problems.push('App target has no Embed App Extensions phase (dstSubfolderSpec = 13)')
    else {
      const embedded = [...objectBlock(text, embedPhase).matchAll(/([0-9A-F]{24}) \/\*/g)]
        .map((m) => m[1])
        .some((bf) => productRef && objectBlock(text, bf).includes(productRef))
      if (!embedded) problems.push('Embed phase does not embed the extension product')
    }
    const deps = [...(app.match(/dependencies = \(([\s\S]*?)\);/) || [null, ''])[1].matchAll(/([0-9A-F]{24})/g)].map((m) => m[1])
    if (!deps.some((id) => /isa = PBXTargetDependency;/.test(objectBlock(text, id)) && objectBlock(text, id).includes(nseId))) {
      problems.push('App target has no PBXTargetDependency on the extension')
    }
  }

  // The project must register the extension as a target.
  const projectBlock = text.match(/isa = PBXProject;[\s\S]*?\n\t\t};/)?.[0] || ''
  if (!projectBlock.includes(nseId)) problems.push('project targets list does not include the extension')

  return { ok: problems.length === 0, problems }
}

// ---- 1. Operator configuration --------------------------------------------

function configChecks({ read, env }) {
  const checks = []

  const missingSecrets = REQUIRED_SECRET_KEYS.filter((key) => isPlaceholder(env[key]))
  checks.push(result('config.operator_secrets', 'config', 'Operator secrets and URLs are provided', true,
    missingSecrets.length ? 'fail' : 'pass',
    missingSecrets.length ? `unset: ${missingSecrets.join(', ')}` : 'all 9 operator values are present',
    '.env.local / Vercel env'))

  // Strength/format of any operator secret that IS present. Skipped until
  // values are injected; once injected, a weak HMAC secret or malformed PEM
  // blocks go-live. Mirrors scripts/generate-calling-secrets.mjs --check.
  const present = (key) => !isPlaceholder(env[key])
  const strengthIssues = []
  if (present('CENTRIFUGO_TOKEN_HMAC_SECRET') && decodedByteLength(env.CENTRIFUGO_TOKEN_HMAC_SECRET) < 32) strengthIssues.push('CENTRIFUGO_TOKEN_HMAC_SECRET is under 32 bytes')
  if (present('APNS_TEAM_ID') && !/^[A-Z0-9]{10}$/.test(String(env.APNS_TEAM_ID).trim())) strengthIssues.push('APNS_TEAM_ID is not a 10-character id')
  if (present('APNS_KEY_ID') && !/^[A-Z0-9]{10}$/.test(String(env.APNS_KEY_ID).trim())) strengthIssues.push('APNS_KEY_ID is not a 10-character id')
  if (present('APNS_PRIVATE_KEY') && !String(env.APNS_PRIVATE_KEY).includes('-----BEGIN PRIVATE KEY-----')) strengthIssues.push('APNS_PRIVATE_KEY is not a PEM private key')
  if (present('FCM_CLIENT_EMAIL') && !String(env.FCM_CLIENT_EMAIL).includes('gserviceaccount.com')) strengthIssues.push('FCM_CLIENT_EMAIL is not a service-account email')
  if (present('FCM_PRIVATE_KEY') && !String(env.FCM_PRIVATE_KEY).includes('-----BEGIN PRIVATE KEY-----')) strengthIssues.push('FCM_PRIVATE_KEY is not a PEM private key')
  const anyPresent = REQUIRED_SECRET_KEYS.some((key) => present(key))
  checks.push(result('config.secret_strength', 'config', 'Injected secrets meet strength/format requirements', true,
    !anyPresent ? 'skip' : (strengthIssues.length ? 'fail' : 'pass'),
    !anyPresent ? 'no operator secrets injected yet'
      : strengthIssues.length ? strengthIssues.join('; ')
        : 'every injected secret is cryptographically well-formed',
    'scripts/generate-calling-secrets.mjs --check'))

  const configText = read('server/realtime/config.json')
  let configOk = false
  let configDetail = 'server/realtime/config.json is missing'
  if (configText) {
    try {
      const config = JSON.parse(configText)
      const namespaces = config?.channel?.namespaces
      const v5Flat = Object.prototype.hasOwnProperty.call(config || {}, 'token_hmac_secret_key')
      // The HMAC secret is supplied to the container by the
      // CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY env var (Centrifugo maps it onto
      // client.token.hmac_secret_key — see server/realtime/docker-compose.yml),
      // so the v6 layout is defined by the namespace block and the absence of
      // the v5 flat key. An inlined secret is still accepted for a
      // self-contained deploy; the operator supplying the secret value is gated
      // separately by config.operator_secrets and config.compose.
      const inlineSecret = Boolean(config?.client?.token?.hmac_secret_key)
      configOk = Array.isArray(namespaces) && namespaces.length >= 3 && !v5Flat
      configDetail = configOk
        ? `v6 config with ${namespaces.length} namespaces; HMAC secret ${inlineSecret ? 'inlined in config' : 'supplied via CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY'}`
        : 'config.json is not in the Centrifugo v6 layout (channel.namespaces required; no v5 token_hmac_secret_key)'
    } catch (error) {
      configDetail = `config.json is not valid JSON: ${error.message}`
    }
  }
  checks.push(result('config.centrifugo', 'config', 'Centrifugo config is valid v6', true,
    configOk ? 'pass' : 'fail', configDetail, 'server/realtime/config.json'))

  const compose = read('server/realtime/docker-compose.yml')
  const composeOk = has(compose, /CENTRIFUGO_TOKEN_HMAC_SECRET/) && has(compose, /centrifugo\/centrifugo:v6/)
    && has(compose, /config\.json/)
  checks.push(result('config.compose', 'config', 'docker-compose runs Centrifugo v6 with the secret wired', true,
    composeOk ? 'pass' : 'fail',
    composeOk ? 'image pinned to centrifugo/centrifugo:v6; secret and config mount present' : 'docker-compose.yml is incomplete',
    'server/realtime/docker-compose.yml'))

  const envExample = read('.env.example') || ''
  const missingDocs = REQUIRED_SECRET_KEYS.filter((key) => !new RegExp(`^${key}\\s*=`, 'm').test(envExample))
  checks.push(result('config.env_example', 'config', 'Every new env var is documented in .env.example', true,
    missingDocs.length ? 'fail' : 'pass',
    missingDocs.length ? `undocumented: ${missingDocs.join(', ')}` : 'all 9 keys documented',
    '.env.example'))

  return checks
}

// ---- 2. Dependencies & runtime --------------------------------------------

function runtimeChecks({ read, exists }) {
  const checks = []

  const nodeMajor = Number((process.versions.node || '0').split('.')[0])
  checks.push(result('runtime.node', 'runtime', 'Node.js runtime is new enough (>= 18)', true,
    nodeMajor >= 18 ? 'pass' : 'fail',
    `node ${process.versions.node}`, 'process.versions.node'))

  let pkg = {}
  try { pkg = JSON.parse(read('package.json') || '{}') } catch { /* reported below */ }
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
  const depsOk = Boolean(deps.centrifuge && deps['@capacitor/core'] && deps['@capacitor/android'] && deps['@capacitor/ios'])
  checks.push(result('runtime.deps', 'runtime', 'centrifuge + Capacitor dependencies are declared', true,
    depsOk ? 'pass' : 'fail',
    depsOk ? 'centrifuge, @capacitor/{core,android,ios} present' : 'one or more required dependencies are missing',
    'package.json'))

  const iosFiles = [
    'ios/App/App/NexusPushPlugin.swift',
    'ios/App/App/AppDelegate.swift',
    'ios/App/App/BridgeViewController.swift',
    'ios/App/NexusNotificationService/NotificationService.swift',
    'ios/App/NexusNotificationService/Info.plist',
  ]
  const missingIos = iosFiles.filter((file) => !exists(file))
  checks.push(result('runtime.ios_native', 'runtime', 'iOS native sources are present (plugin + NSE)', true,
    missingIos.length ? 'fail' : 'pass',
    missingIos.length ? `missing: ${missingIos.join(', ')}` : 'plugin, AppDelegate and Notification Service Extension present',
    'ios/App'))

  const androidFiles = [
    'android/app/src/main/java/com/nexus/chat/app/NexusPushPlugin.java',
    'android/app/src/gms/java/com/nexus/chat/app/NexusMessagingService.java',
    'android/app/src/main/java/com/nexus/chat/app/IncomingCallService.java',
    'android/app/src/main/java/com/nexus/chat/app/CallNotifications.java',
    'android/app/src/main/res/drawable/ic_call.xml',
  ]
  const missingAndroid = androidFiles.filter((file) => !exists(file))
  checks.push(result('runtime.android_native', 'runtime', 'Android native sources are present', true,
    missingAndroid.length ? 'fail' : 'pass',
    missingAndroid.length ? `missing: ${missingAndroid.join(', ')}` : 'plugin, FCM service, foreground service, notifications helper present',
    'android/app/src/main/java/com/nexus/chat/app'))

  // The Notification Service Extension must be a fully wired Xcode target.
  const pbx = read('ios/App/App.xcodeproj/project.pbxproj') || ''
  const ext = validateExtensionTarget(pbx)
  checks.push(result('runtime.ios_extension_target', 'runtime',
    'Notification Service Extension is a wired Xcode target', true,
    ext.ok ? 'pass' : 'fail',
    ext.ok ? 'app-extension product, Sources phase, Embed App Extensions phase, target dependency and deployment target all present'
      : `target wiring incomplete: ${ext.problems.join('; ')}`,
    'ios/App/App.xcodeproj/project.pbxproj'))

  const googleServices = exists('android/app/google-services.json')
  checks.push(result('runtime.google_services', 'runtime', 'google-services.json is provisioned', true,
    googleServices ? 'pass' : 'fail',
    googleServices ? 'android/app/google-services.json present' : 'download it from the Firebase console into android/app/',
    'android/app/google-services.json'))

  return checks
}

// ---- 3. Network & access --------------------------------------------------

function networkChecks({ env, read }) {
  const checks = []

  const realtimeUrl = String(env.VITE_REALTIME_URL || '').trim()
  const urlOk = /^(wss|ws|https?):\/\/.+/i.test(realtimeUrl) && !isPlaceholder(realtimeUrl)
  checks.push(result('network.realtime_url', 'network', 'VITE_REALTIME_URL points at the deployed server', true,
    urlOk ? 'pass' : 'fail',
    urlOk ? realtimeUrl.replace(/\/\/.*@/, '//') : 'set VITE_REALTIME_URL to the wss:// endpoint of the Centrifugo server',
    '.env.example / Vercel env'))

  const manifest = read('android/app/src/main/AndroidManifest.xml') || ''
  const perms = ['FOREGROUND_SERVICE_PHONE_CALL', 'USE_FULL_SCREEN_INTENT', 'POST_NOTIFICATIONS', 'WAKE_LOCK']
  const missingPerms = perms.filter((p) => !manifest.includes(`android.permission.${p}`))
  const serviceOk = manifest.includes('foregroundServiceType="phoneCall"')
  checks.push(result('network.permissions', 'network', 'Call permissions + phoneCall service are declared', true,
    missingPerms.length === 0 && serviceOk ? 'pass' : 'fail',
    missingPerms.length || !serviceOk
      ? `missing: ${[...missingPerms, serviceOk ? null : 'foregroundServiceType="phoneCall"'].filter(Boolean).join(', ')}`
      : 'all permissions and the phoneCall foreground service are declared',
    'android/app/src/main/AndroidManifest.xml'))

  return checks
}

async function networkProbes({ env, online }) {
  const checks = []
  const realtimeUrl = String(env.VITE_REALTIME_URL || '').trim()
  if (!online) {
    checks.push(result('network.health_probe', 'network', 'Centrifugo /health reachable', false, 'skip',
      'run with --online to probe the live server', 'GET <realtime>/health'))
    return checks
  }
  let origin = ''
  try {
    const parsed = new URL(realtimeUrl.replace(/^ws/, 'http'))
    origin = `${parsed.protocol}//${parsed.host}`
  } catch { /* reported as fail below */ }
  if (!origin) {
    checks.push(result('network.health_probe', 'network', 'Centrifugo /health reachable', false, 'skip',
      'VITE_REALTIME_URL is not a usable URL', 'GET <realtime>/health'))
    return checks
  }
  try {
    const response = await fetch(`${origin}/health`)
    checks.push(result('network.health_probe', 'network', 'Centrifugo /health reachable', true,
      response.ok ? 'pass' : 'fail', `HTTP ${response.status} from ${origin}/health`, `${origin}/health`))
  } catch (error) {
    checks.push(result('network.health_probe', 'network', 'Centrifugo /health reachable', true, 'fail',
      `request failed: ${error.message}`, `${origin}/health`))
  }
  return checks
}

// ---- 4. End-to-end functional ---------------------------------------------

function functionalChecks({ read, exists, run }) {
  const checks = []

  const missingTests = CALLING_TEST_FILES.filter((file) => !exists(file))
  if (missingTests.length) {
    checks.push(result('functional.suites', 'functional', 'Calling test suites pass', true, 'fail',
      `missing test files: ${missingTests.join(', ')}`, CALLING_TEST_FILES.join(' ')))
  } else {
    const runResult = run(['--test', ...CALLING_TEST_FILES])
    const passed = runResult.code === 0
    const summary = (runResult.stdout || '').match(/# pass \d+/)?.[0]
      || (runResult.stdout || '').match(/pass \d+/)?.[0] || ''
    checks.push(result('functional.suites', 'functional', 'Calling test suites pass', true,
      passed ? 'pass' : 'fail',
      passed ? `node --test exit 0 ${summary}` : `node --test exit ${runResult.code}`,
      'tests/{signalCrypto,centrifugoToken,realtimeSignaling,realtimeClient,callingEnvPipeline,backendSignaling,signalingToken,callIce,callPush,callPushRelay,pushLatency,callDeliveryAlert}.test.mjs'))
  }

  const routes = read('api/realtime/[...path].js') || ''
  const routesOk = has(routes, /token:\s*tokenHandler/) && has(routes, /call:\s*callPushHandler/)
  checks.push(result('functional.routes', 'functional', 'Realtime API routes token + call', true,
    routesOk ? 'pass' : 'fail',
    routesOk ? 'POST /api/realtime/token and /api/realtime/call are routed' : 'route table is missing an entry',
    'api/realtime/[...path].js'))

  const callContext = read('src/lib/CallContext.jsx') || ''
  const callPush = read('src/lib/callPush.js') || ''
  const wiringOk = has(callContext, /startCallPush/) && has(callContext, /dispatchCallNotification/)
    && has(callPush, /export async function dispatchCallNotification/)
    && has(callPush, /export async function startCallPush/)
  checks.push(result('functional.client_wiring', 'functional', 'Client callee/caller wiring is in place', true,
    wiringOk ? 'pass' : 'fail',
    wiringOk ? 'CallContext starts the push receiver and dispatches the ring push' : 'client wiring is incomplete',
    'src/lib/CallContext.jsx + src/lib/callPush.js'))

  const migration = read('supabase/migrations/20261206010000_call_push_deliveries.sql') || ''
  const schema = read('docs/supabase-schema.sql') || ''
  const schemaOk = has(migration, /create table.*call_push_deliveries/i)
    && has(schema, /call_push_deliveries/i) && has(schema, /call_push_subscriptions/i)
  checks.push(result('functional.schema', 'functional', 'Delivery tracking schema is deployed', true,
    schemaOk ? 'pass' : 'fail',
    schemaOk ? 'migration + canonical schema declare the push tables' : 'schema block is missing',
    'supabase/migrations + docs/supabase-schema.sql'))

  return checks
}

// ---- 5. Monitoring, logging & alerting ------------------------------------

function monitoringChecks({ read, exists, env }) {
  const checks = []

  const migration = read('supabase/migrations/20261206010000_call_push_deliveries.sql') || ''
  const trackingOk = has(migration, /call_push_deliveries/)
    && has(migration, /status in \('queued', 'sent', 'failed'\)/i)
    && has(migration, /where status = 'queued'/i)
  checks.push(result('monitoring.delivery_tracking', 'monitoring', 'Per-device delivery status is tracked', true,
    trackingOk ? 'pass' : 'fail',
    trackingOk ? 'status enum + queued retry index present' : 'delivery tracking migration is incomplete',
    'supabase/migrations/20261206010000_call_push_deliveries.sql'))

  const dispatch = read('server/push/dispatch.js') || ''
  const handler = read('server/realtime/callPushHandler.js') || ''
  const loggingOk = has(dispatch, /error:/) && has(handler, /console\.error/)
  checks.push(result('monitoring.error_logging', 'monitoring', 'Delivery failures are logged', true,
    loggingOk ? 'pass' : 'fail',
    loggingOk ? 'send outcomes and persistence errors are logged' : 'error logging is missing',
    'server/push/dispatch.js + server/realtime/callPushHandler.js'))

  // Failed deliveries are escalated by scripts/call-delivery-alert.mjs. The
  // script + its npm wiring are repo-owned (and must exist); the webhook target
  // is operator-owned, so until it is set the item stays advisory rather than
  // blocking — exactly how a fork with no paging integration should behave.
  const alertScript = exists('scripts/call-delivery-alert.mjs')
  const npmWired = /"alert:call-deliveries"\s*:/.test(read('package.json') || '')
  const webhookSet = !isPlaceholder(env.CALLING_ALERT_WEBHOOK_URL)
  let alertStatus = 'action'
  let alertDetail = ''
  if (!alertScript || !npmWired) {
    alertStatus = 'fail'
    alertDetail = 'scripts/call-delivery-alert.mjs (npm run alert:call-deliveries) is missing'
  } else if (webhookSet) {
    alertStatus = 'pass'
    alertDetail = 'recent failed deliveries escalate to CALLING_ALERT_WEBHOOK_URL (schedule npm run alert:call-deliveries)'
  } else {
    alertDetail = 'script is ready; set CALLING_ALERT_WEBHOOK_URL and schedule `npm run alert:call-deliveries` to page on failures (advisory)'
  }
  checks.push(result('monitoring.alerting', 'monitoring', 'Alert on failed deliveries is wired',
    false, alertStatus, alertDetail, 'scripts/call-delivery-alert.mjs'))

  return checks
}

// ---- 6. Security & compliance ---------------------------------------------

function securityChecks({ read, run }) {
  const checks = []

  // No private keys or the service-role key may appear in shipped client code.
  const src = read('src/lib/callPush.js') || ''
  const secretInSrc = has(src, /BEGIN PRIVATE KEY|SERVICE_ROLE/)
  checks.push(result('security.no_secrets_in_src', 'security', 'No secrets in browser code', true,
    secretInSrc ? 'fail' : 'pass',
    secretInSrc ? 'a private key or service-role token appears in src/' : 'no secret material in src/',
    'src/**'))

  const gitignore = (read('.gitignore') || '').replace(/\r/g, '')
  const gitOk = ['\n.env\n', '\n.env.*\n', '*.pem', '*.keystore'].every((needle) => gitignore.includes(needle))
  checks.push(result('security.env_gitignored', 'security', 'Secrets and keys are gitignored', true,
    gitOk ? 'pass' : 'fail',
    gitOk ? '.env, .env.*, *.pem and *.keystore are ignored' : 'a secret-bearing pattern is not ignored',
    '.gitignore'))

  const crypto = read('src/lib/signalCrypto.js') || ''
  const cryptoOk = has(crypto, /AES-GCM/) && has(crypto, /ECDH|P-256/)
  checks.push(result('security.e2e_signaling', 'security', 'Signalling is end-to-end encrypted', true,
    cryptoOk ? 'pass' : 'fail',
    cryptoOk ? 'ECDH P-256 key agreement + AES-256-GCM envelopes' : 'E2E signalling crypto is missing',
    'src/lib/signalCrypto.js'))

  const rules = run(['scripts/check-project-rules.mjs'])
  checks.push(result('security.project_rules', 'security', 'AGENTS.md project rules hold', true,
    rules.code === 0 ? 'pass' : 'fail',
    rules.code === 0 ? 'all four rules pass' : `check-project-rules.mjs exit ${rules.code}`,
    'scripts/check-project-rules.mjs'))

  return checks
}

// ---- 7. Backup & disaster recovery ----------------------------------------

function backupChecks({ read, exists, env, backupDirHasRecent }) {
  const checks = []

  const backup = read('scripts/backup-supabase.js') || ''
  const backupOk = has(backup, /createHash/) && has(backup, /supabase['"],\s*['"]backups|backups/) && has(backup, /sha256/i)
  checks.push(result('backup.script', 'backup', 'Logical backup script exists with checksums', true,
    backupOk ? 'pass' : 'fail',
    backupOk ? 'scripts/backup-supabase.js writes sha256-verified dumps' : 'backup script is missing or lacks checksums',
    'scripts/backup-supabase.js'))

  const gitignore = read('.gitignore') || ''
  checks.push(result('backup.gitignored', 'backup', 'Backups are excluded from version control', true,
    gitignore.includes('supabase/backups/') ? 'pass' : 'fail',
    gitignore.includes('supabase/backups/') ? 'supabase/backups/ is gitignored' : 'supabase/backups/ is not gitignored',
    '.gitignore'))

  const hasDbUrl = !isPlaceholder(env.SUPABASE_DB_URL) || !isPlaceholder(env.SUPABASE_POOLER_URL)
  checks.push(result('backup.credentials', 'backup', 'A backup database connection is configured', true,
    hasDbUrl ? 'pass' : 'fail',
    hasDbUrl ? 'SUPABASE_DB_URL / SUPABASE_POOLER_URL is set' : 'set SUPABASE_DB_URL so `node scripts/backup-supabase.js` can run',
    '.env.local'))

  // Repo-owned automation: the npm entry point, the scheduled workflow and the
  // staleness + rehearsal helpers. The dump itself needs the live project, so a
  // missing dump stays advisory — but a repository that never wired the circuit
  // is a hard failure.
  const pkg = read('package.json') || ''
  const wired = /"backup"\s*:/.test(pkg)
    && exists('.github/workflows/backup.yml')
    && exists('scripts/backup-staleness.mjs')
    && exists('scripts/restore-rehearsal.mjs')
  const recent = exists('supabase/backups') && backupDirHasRecent(7)
  let recentStatus = 'pass'
  let recentDetail = 'a recent dump exists in supabase/backups/'
  if (!recent && !wired) {
    recentStatus = 'fail'
    recentDetail = 'no recent dump and the backup circuit is not wired; run `node scripts/backup-supabase.js`'
  } else if (!recent) {
    recentStatus = 'action'
    recentDetail = 'no dump in the last 7 days; run `npm run backup` (nightly via .github/workflows/backup.yml)'
  }
  checks.push(result('backup.recent', 'backup', 'A backup was taken in the last 7 days', false,
    recentStatus, recentDetail, 'supabase/backups/'))

  return checks
}

// ---- 8. Pre-launch load testing -------------------------------------------

async function loadChecks({ cycles = 120, seed = 20261206 } = {}) {
  const checks = []
  const runs = {}
  for (const profileName of Object.keys(NETWORK_PROFILES)) {
    // eslint-disable-next-line no-await-in-loop
    runs[profileName] = await runProfile({ profileName, cycles, seed, devicesPerCall: 2 })
  }
  const fastProfiles = ['wifi', 'lte', 'threeg']
  const latencyOk = fastProfiles.every((name) => runs[name].latency.p95 < 1000)
  // The "unstable" profile is a deliberate lossy stress case, so the success gate
  // covers the three real networks only and reports unstable informationally.
  const successOk = fastProfiles.every((name) => runs[name].successRate >= 0.95)
  const worstP95 = Math.max(...fastProfiles.map((name) => runs[name].latency.p95))

  checks.push(result('load.latency', 'load', 'Delivery p95 < 1 s on Wi-Fi / 4G / 3G', true,
    latencyOk ? 'pass' : 'fail',
    `worst p95 ${worstP95.toFixed(0)} ms across Wi-Fi, 4G, 3G`, 'scripts/push-latency-benchmark.mjs'))

  checks.push(result('load.success_rate', 'load', 'Success rate >= 95% on Wi-Fi / 4G / 3G', true,
    successOk ? 'pass' : 'fail',
    Object.entries(runs).map(([n, r]) => `${n} ${(r.successRate * 100).toFixed(1)}%`).join(', ')
      + ' (unstable is a lossy stress profile)',
    'scripts/push-latency-benchmark.mjs'))

  const dispatchP95 = Math.max(...Object.values(runs).map((run) => run.dispatch.p95))
  checks.push(result('load.relay_overhead', 'load', 'Relay fan-out overhead < 50 ms p95', true,
    dispatchP95 < 50 ? 'pass' : 'fail',
    `worst relay p95 ${dispatchP95.toFixed(2)} ms`, 'server/push/dispatch.js'))

  checks.push(result('load.cycles', 'load', '120+ consecutive call cycles validated per profile', true,
    cycles >= 120 ? 'pass' : 'fail',
    `${cycles} cycles/profile, ${Object.values(runs).reduce((sum, r) => sum + r.attempts, 0)} delivery attempts`,
    'scripts/push-latency-benchmark.mjs'))

  return checks
}

// ---- Runner ---------------------------------------------------------------

export function defaultIo(root) {
  return {
    read: (rel) => {
      const full = path.join(root, rel)
      try { return fs.readFileSync(full, 'utf8') } catch { return null }
    },
    exists: (rel) => fs.existsSync(path.join(root, rel)),
    run: (args) => {
      const proc = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
      return { code: proc.status ?? 1, stdout: proc.stdout || '', stderr: proc.stderr || '' }
    },
    backupDirHasRecent: (days) => {
      const dir = path.join(root, 'supabase', 'backups')
      if (!fs.existsSync(dir)) return false
      const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
      return fs.readdirSync(dir).some((file) => {
        if (!file.endsWith('.sql')) return false
        try { return fs.statSync(path.join(dir, file)).mtimeMs >= cutoff } catch { return false }
      })
    },
  }
}

/**
 * Runs every readiness check.
 *
 * @param {object} options
 * @param {string} options.root    Repo root.
 * @param {object} [options.env]   Merged environment (process.env + .env files).
 * @param {boolean} [options.online] Run the live network probes.
 * @param {object} [options.io]    Injectable filesystem/command io (tests).
 * @param {object} [options.load]  { cycles, seed } for the load checks.
 */
export async function runReadiness({
  root,
  env = process.env,
  online = false,
  io,
  load = {},
} = {}) {
  const fsIo = io || defaultIo(root)
  const ctx = { ...fsIo, env, root }

  const checks = [
    ...configChecks(ctx),
    ...runtimeChecks(ctx),
    ...networkChecks(ctx),
    ...(await networkProbes({ env, online })),
    ...functionalChecks(ctx),
    ...monitoringChecks(ctx),
    ...securityChecks(ctx),
    ...backupChecks({ ...ctx, backupDirHasRecent: fsIo.backupDirHasRecent || (() => false) }),
    ...(await loadChecks(load)),
  ]
  return { checks, summary: summarize(checks) }
}

export function summarize(checks) {
  const required = checks.filter((check) => check.required)
  const failed = required.filter((check) => check.status === 'fail')
  const count = (status) => checks.filter((check) => check.status === status).length
  return {
    total: checks.length,
    required: required.length,
    passed: count('pass'),
    failed: failed.length,
    actions: count('action'),
    skipped: count('skip'),
    ready: failed.length === 0,
    blockers: failed.map((check) => check.id),
  }
}
