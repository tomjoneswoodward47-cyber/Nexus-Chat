import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  AUTH_BOOTSTRAP_TIMEOUT_MS,
  WORKSPACE_VERIFY_TIMEOUT_MS,
  isTimeoutError,
  toRetryableError,
  withTimeout,
} from '../src/lib/withTimeout.js'
import { describeSupabaseEnv, logSupabaseEnvDiagnostics } from '../src/lib/envDiagnostics.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

// ---- Bounded waits --------------------------------------------------------

test('withTimeout rejects a stalled promise with a structured timeout error', async () => {
  const never = new Promise(() => {})
  await assert.rejects(
    () => withTimeout(never, 20, 'stalled'),
    (error) => error.code === 'timeout' && /stalled/.test(error.message) && isTimeoutError(error),
  )
})

test('withTimeout passes a settled promise straight through', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 1000), 'ok')
  assert.equal(isTimeoutError(new Error('plain')), false)
})

test('the bootstrap deadlines are explicit and bounded', () => {
  for (const ms of [AUTH_BOOTSTRAP_TIMEOUT_MS, WORKSPACE_VERIFY_TIMEOUT_MS]) {
    assert.ok(Number.isFinite(ms) && ms > 0 && ms <= 30_000, `${ms} must be a sane positive deadline`)
  }
})

test('toRetryableError normalises a timeout into a retryable message', () => {
  const timeout = new Error('Session lookup timed out.')
  timeout.code = 'timeout'
  const result = toRetryableError(timeout, 'custom timeout copy')
  assert.equal(result.code, 'timeout')
  assert.equal(result.message, 'custom timeout copy')
})

// ---- "Verifying workspace" can never hang ---------------------------------

test('the workspace guard is bounded and offers Retry / Sign out', () => {
  const guard = read('src/components/AdminGuard.jsx')
  assert.match(guard, /withTimeout/)
  assert.match(guard, /WORKSPACE_VERIFY_TIMEOUT_MS/)
  assert.match(guard, /setVerifyError/)
  assert.match(guard, /onRetry=\{handleRetry\}/)
  assert.match(guard, /onSignOut=\{handleSignOut\}/)
  // Fail-closed behaviour is preserved.
  assert.match(guard, /getAuthenticatorAssuranceLevel/)
  assert.match(guard, /has_role/)
})

test('the session bootstrap is bounded, structured and retryable', () => {
  const context = read('src/lib/AuthContext.jsx')
  assert.match(context, /withTimeout/)
  assert.match(context, /AUTH_BOOTSTRAP_TIMEOUT_MS/)
  assert.match(context, /setAuthError/)
  assert.match(context, /retryAuth/)

  const state = read('src/lib/authContextState.jsx')
  assert.match(state, /authError: null/)
  assert.match(state, /retryAuth:/)
})

test('the auth and app guards surface the same retry escape hatch', () => {
  for (const file of ['src/components/AuthGuard.jsx', 'src/components/ProtectedRoute.jsx']) {
    const source = read(file)
    assert.match(source, /authError/)
    assert.match(source, /onRetry=\{retryAuth\}/)
    assert.match(source, /onSignOut=\{handleSignOut\}/)
  }
})

test('the loading splash renders an actionable error state', () => {
  const splash = read('src/components/LoadingExperience.jsx')
  assert.match(splash, /onRetry/)
  assert.match(splash, /onSignOut/)
  assert.match(splash, /role=\{failed \? 'alert' : 'status'\}/)
})

// ---- Environment diagnostics ----------------------------------------------

test('env diagnostics describe the build without leaking key material', () => {
  const ready = describeSupabaseEnv({
    VITE_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'public-anon-value',
    MODE: 'production',
    PROD: true,
  })
  assert.equal(ready.configured, true)
  assert.equal(ready.host, 'abcdefghijklmnopqrst.supabase.co')
  assert.equal(ready.anonKeyPresent, true)
  assert.equal(Object.values(ready).includes('public-anon-value'), false)

  const missingUrl = describeSupabaseEnv({ VITE_SUPABASE_ANON_KEY: 'k', MODE: 'production' })
  assert.equal(missingUrl.urlPresent, false)
  assert.equal(missingUrl.configured, false)
})

test('env diagnostics log a clear error when the Supabase config is missing', () => {
  const original = console.error
  const calls = []
  console.error = (...args) => { calls.push(args) }
  try {
    const info = logSupabaseEnvDiagnostics({ MODE: 'production' })
    assert.equal(info.configured, false)
    assert.equal(calls.length, 1)
    assert.match(String(calls[0][0]), /Missing Supabase configuration/)
  } finally {
    console.error = original
  }
})

// ---- Android header / safe area -------------------------------------------

test('the shared header reserves the Android status-bar inset', () => {
  const css = read('src/index.css')
  assert.match(css, /--safe-area-top:\s*env\(safe-area-inset-top/)
  assert.match(css, /\.app-topbar\s*\{[\s\S]*padding-top:\s*calc\([^)]*var\(--safe-area-top/)
  assert.match(read('src/components/Header.jsx'), /className="app-topbar sticky top-0/)
})

test('the auth shells size against the dynamic viewport unit', () => {
  for (const file of ['src/components/AuthShell.jsx', 'src/components/AuthLayout.jsx']) {
    assert.match(read(file), /min-h-dvh/)
  }
})
