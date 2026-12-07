import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MANAGED_KEYS,
  buildManagedBlock,
  decodedByteLength,
  formatValue,
  generateHmacSecret,
  looksPlaceholder,
  parseEnv,
  resolveValue,
  stripManagedBlock,
  validateSecrets,
} from '../scripts/generate-calling-secrets.mjs'

const HMAC_SPEC = MANAGED_KEYS.find((spec) => spec.key === 'CENTRIFUGO_TOKEN_HMAC_SECRET')

test('generateHmacSecret mints 384-bit secrets that differ each call', () => {
  const a = generateHmacSecret()
  const b = generateHmacSecret()
  assert.notEqual(a, b)
  assert.ok(decodedByteLength(a) >= 48, `expected >= 48 bytes, got ${decodedByteLength(a)}`)
})

test('resolveValue keeps a strong existing HMAC but rotates on --force', () => {
  const strong = generateHmacSecret()
  assert.equal(resolveValue(HMAC_SPEC, { existing: { CENTRIFUGO_TOKEN_HMAC_SECRET: strong }, force: false }), strong)
  assert.notEqual(resolveValue(HMAC_SPEC, { existing: { CENTRIFUGO_TOKEN_HMAC_SECRET: strong }, force: true }), strong)
})

test('resolveValue replaces a weak or placeholder HMAC', () => {
  const weak = resolveValue(HMAC_SPEC, { existing: { CENTRIFUGO_TOKEN_HMAC_SECRET: 'short' }, force: false })
  assert.ok(decodedByteLength(weak) >= 48)
  const placeholder = resolveValue(HMAC_SPEC, { existing: { CENTRIFUGO_TOKEN_HMAC_SECRET: 'changeme' }, force: false })
  assert.ok(decodedByteLength(placeholder) >= 48)
})

test('resolveValue preserves an operator-supplied value', () => {
  const spec = MANAGED_KEYS.find((item) => item.key === 'APNS_TEAM_ID')
  assert.equal(resolveValue(spec, { existing: { APNS_TEAM_ID: 'ABCDE12345' }, force: false }), 'ABCDE12345')
  assert.equal(resolveValue(spec, { existing: {}, force: false }), '')
})

test('formatValue flattens PEM keys to a single line with literal \\n', () => {
  const pem = '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n'
  const flat = formatValue(pem, { multiline: true })
  assert.ok(!flat.includes('\n'))
  assert.ok(flat.includes('\\n'))
})

test('buildManagedBlock wraps every managed key between the markers', () => {
  const values = Object.fromEntries(MANAGED_KEYS.map((spec) => [spec.key, spec.default ?? 'x']))
  const block = buildManagedBlock(values)
  for (const spec of MANAGED_KEYS) assert.ok(block.includes(`${spec.key}=`), `missing ${spec.key}`)
  assert.match(block, /# >>> calling-notifications/)
  assert.match(block, /# <<< calling-notifications/)
})

test('stripManagedBlock removes a previously written block', () => {
  const raw = 'FOO=bar\n\n# >>> calling-notifications (managed by scripts/generate-calling-secrets.mjs) >>>\nAPNS_TOPIC=com.nexus.chat.app\n# <<< calling-notifications (managed) <<<\n'
  const stripped = stripManagedBlock(raw)
  assert.equal(stripped.includes('APNS_TOPIC'), false)
  assert.ok(stripped.includes('FOO=bar'))
})

test('parseEnv reads quoted and bare values (and ignores comments)', () => {
  const parsed = parseEnv('# comment\nA=1\nB="two words"\nC=\'three\'\n')
  assert.deepEqual(parsed, { A: '1', B: 'two words', C: 'three' })
})

test('validateSecrets reports pending until every operator value is supplied', () => {
  const { ok, pending } = validateSecrets({ CENTRIFUGO_TOKEN_HMAC_SECRET: generateHmacSecret() })
  assert.equal(ok, false)
  assert.ok(pending.includes('APNS_TEAM_ID'))
  assert.ok(pending.includes('FCM_PRIVATE_KEY'))
})

test('validateSecrets passes on a fully populated, well-formed environment', () => {
  const env = {
    CENTRIFUGO_TOKEN_HMAC_SECRET: generateHmacSecret(),
    VITE_REALTIME_URL: 'wss://rt.nexus-chat-world.com/connection/websocket',
    APNS_TEAM_ID: 'ABCDE12345',
    APNS_KEY_ID: 'FGHIJ67890',
    APNS_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----',
    APNS_TOPIC: 'com.nexus.chat.app',
    FCM_PROJECT_ID: 'nexus-chat',
    FCM_CLIENT_EMAIL: 'firebase-adminsdk-abc@nexus-chat.iam.gserviceaccount.com',
    FCM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----',
  }
  const { ok, issues, pending } = validateSecrets(env)
  assert.deepEqual(issues, [])
  assert.deepEqual(pending, [])
  assert.equal(ok, true)
})

test('validateSecrets flags malformed injected values', () => {
  const { issues } = validateSecrets({
    CENTRIFUGO_TOKEN_HMAC_SECRET: 'too-short',
    APNS_TEAM_ID: 'not10chars',
    FCM_CLIENT_EMAIL: 'someone@not-a-service-account.example',
  })
  assert.ok(issues.some((issue) => issue.includes('CENTRIFUGO_TOKEN_HMAC_SECRET')))
  assert.ok(issues.some((issue) => issue.includes('APNS_TEAM_ID')))
  assert.ok(issues.some((issue) => issue.includes('FCM_CLIENT_EMAIL')))
})

test('looksPlaceholder treats unset/templated values as missing', () => {
  assert.equal(looksPlaceholder(''), true)
  assert.equal(looksPlaceholder('changeme'), true)
  assert.equal(looksPlaceholder('your_key'), true)
  assert.equal(looksPlaceholder('a-real-value-1234'), false)
})
