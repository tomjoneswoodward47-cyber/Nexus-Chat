import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  defaultIo,
  isPlaceholder,
  runReadiness,
  summarize,
  validateExtensionTarget,
} from '../scripts/lib/calling-readiness.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Never spawn real child processes in tests: stub the command runner.
function testIo() {
  return { ...defaultIo(ROOT), run: () => ({ code: 0, stdout: 'pass 1', stderr: '' }) }
}

// A fresh checkout is bare: android/app/google-services.json is operator-owned
// and gitignored, so it exists only on a machine that downloaded or generated
// it locally. Normalise that away so the "bare installation" assertions do not
// depend on whatever happens to be on the developer's disk.
function bareIo() {
  const io = testIo()
  return {
    ...io,
    exists: (rel) => (rel.replace(/\\/g, '/') === 'android/app/google-services.json' ? false : io.exists(rel)),
  }
}

test('isPlaceholder treats unset and template values as missing', () => {
  assert.equal(isPlaceholder(''), true)
  assert.equal(isPlaceholder(undefined), true)
  assert.equal(isPlaceholder('your_random_secret'), true)
  assert.equal(isPlaceholder('changeme'), true)
  assert.equal(isPlaceholder('a-real-value-1234'), false)
})

test('summarize marks the gate not-ready when a required check fails', () => {
  const checks = [
    { id: 'a', required: true, status: 'pass' },
    { id: 'b', required: true, status: 'fail' },
    { id: 'c', required: false, status: 'action' },
    { id: 'd', required: false, status: 'skip' },
  ]
  const summary = summarize(checks)
  assert.equal(summary.ready, false)
  assert.equal(summary.failed, 1)
  assert.deepEqual(summary.blockers, ['b'])
  assert.equal(summary.passed, 1)
  assert.equal(summary.actions, 1)
  assert.equal(summary.skipped, 1)

  assert.equal(summarize([{ id: 'x', required: true, status: 'pass' }]).ready, true)
})

test('runReadiness covers all eight categories on a bare installation', async () => {
  const { checks, summary } = await runReadiness({
    root: ROOT,
    env: { ...process.env },
    online: false,
    io: testIo(),
    load: { cycles: 120, seed: 1 },
  })

  const categories = new Set(checks.map((check) => check.category))
  for (const id of ['config', 'runtime', 'network', 'functional', 'monitoring', 'security', 'backup', 'load']) {
    assert.ok(categories.has(id), `missing category ${id}`)
  }
  // Every check carries the full result shape.
  for (const check of checks) {
    assert.ok(check.id && check.title && check.detail)
    assert.ok(['pass', 'fail', 'action', 'skip'].includes(check.status))
    assert.equal(typeof check.required, 'boolean')
  }
  assert.equal(summary.total, checks.length)
})

test('repo-owned checks pass without any operator secrets', async () => {
  const { checks } = await runReadiness({
    root: ROOT,
    env: {}, // deliberately empty: no operator secrets
    online: false,
    io: bareIo(),
    load: { cycles: 120, seed: 1 },
  })
  const status = Object.fromEntries(checks.map((check) => [check.id, check.status]))

  // These are satisfied by the repository itself.
  for (const id of [
    'config.centrifugo', 'config.compose', 'config.env_example',
    'runtime.node', 'runtime.deps', 'runtime.ios_native', 'runtime.android_native',
    'runtime.ios_extension_target',
    'functional.routes', 'functional.client_wiring', 'functional.schema',
    'monitoring.delivery_tracking', 'monitoring.error_logging',
    'security.no_secrets_in_src', 'security.env_gitignored', 'security.e2e_signaling', 'security.project_rules',
    'backup.script', 'backup.gitignored',
    'load.latency', 'load.success_rate', 'load.relay_overhead', 'load.cycles',
  ]) {
    assert.equal(status[id], 'pass', `expected ${id} to pass, got ${status[id]}`)
  }

  // Secret-strength is advisory until any operator secret is injected.
  assert.equal(status['config.secret_strength'], 'skip')

  // These require things only the operator can supply, so a bare installation must block.
  for (const id of ['config.operator_secrets', 'network.realtime_url', 'runtime.google_services']) {
    assert.equal(status[id], 'fail', `expected ${id} to be a blocker, got ${status[id]}`)
  }
  assert.equal(status['network.health_probe'], 'skip')
})

test('secret strength passes on a strong HMAC and fails on a weak one', async () => {
  const strong = await runReadiness({
    root: ROOT,
    env: { CENTRIFUGO_TOKEN_HMAC_SECRET: Buffer.alloc(48, 7).toString('base64') },
    online: false,
    io: testIo(),
    load: { cycles: 120, seed: 1 },
  })
  const strongCheck = strong.checks.find((check) => check.id === 'config.secret_strength')
  assert.equal(strongCheck.status, 'pass')

  const weak = await runReadiness({
    root: ROOT,
    env: { CENTRIFUGO_TOKEN_HMAC_SECRET: 'short' },
    online: false,
    io: testIo(),
    load: { cycles: 120, seed: 1 },
  })
  const weakCheck = weak.checks.find((check) => check.id === 'config.secret_strength')
  assert.equal(weakCheck.status, 'fail')
  assert.match(weakCheck.detail, /under 32 bytes/)
})

test('validateExtensionTarget confirms the real project wires the NSE target', () => {
  const pbx = fs.readFileSync(path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8')
  const result = validateExtensionTarget(pbx)
  assert.deepEqual(result.problems, [])
  assert.equal(result.ok, true)
})

test('validateExtensionTarget normalises CRLF line endings', () => {
  const pbx = fs.readFileSync(path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8')
  const crlf = pbx.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
  assert.equal(validateExtensionTarget(crlf).ok, true)
})

test('project.pbxproj is structurally balanced (no corruption from edits)', () => {
  const pbx = fs.readFileSync(path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8')
  const count = (ch) => (pbx.match(new RegExp(`\\${ch}`, 'g')) || []).length
  assert.equal(count('{'), count('}'), 'unbalanced braces')
  assert.equal(count('('), count(')'), 'unbalanced parentheses')
})

test('validateExtensionTarget rejects a project without the extension target', () => {
  assert.equal(validateExtensionTarget('').ok, false)
  assert.match(validateExtensionTarget('/* empty project */').problems[0], /NexusNotificationService/)
})


test('online probes are skipped when --online is not set', async () => {
  const { checks } = await runReadiness({ root: ROOT, env: {}, online: false, io: testIo(), load: { cycles: 120, seed: 1 } })
  const probe = checks.find((check) => check.id === 'network.health_probe')
  assert.equal(probe.status, 'skip')
  assert.equal(probe.required, false)
})
