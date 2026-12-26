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
  assert.match(css, /--safe-area-top:\s*max\(env\(safe-area-inset-top/)
  assert.match(css, /\.app-topbar\s*\{[\s\S]*padding-top:\s*calc\([^)]*var\(--safe-area-top/)
  assert.match(read('src/components/Header.jsx'), /className="app-topbar sticky top-0/)
})

test('the shared header is a full-bleed, non-shrinking sticky bar', () => {
  // `shrink-0` stops a tall page from squashing the bar inside a flex column.
  assert.match(read('src/components/Header.jsx'), /app-topbar sticky top-0[^"]*shrink-0/)
  // Public pages must render the header OUTSIDE their centred content column.
  // Nesting it inside the padded `max-w-7xl` wrapper inset the sticky bar and
  // left a scrolling gap above it on Android, unlike the app shell / download.
  for (const file of [
    'src/pages/AuthLanding.jsx',
    'src/pages/DeleteAccountPage.jsx',
    'src/pages/LegalPage.jsx',
  ]) {
    assert.doesNotMatch(
      read(file),
      /max-w-7xl[\s\S]{0,160}<Header \/>/,
      `${file} nests the header inside the centred wrapper`,
    )
  }
})

test('the auth shells size against the dynamic viewport unit', () => {
  for (const file of ['src/components/AuthShell.jsx', 'src/components/AuthLayout.jsx']) {
    assert.match(read(file), /min-h-dvh/)
  }
})

// ---- Boot -> intro -> preloader/verify -> onboarding -> app ----------------

test('the boot splash keyframes are top-level so the animation is not dropped', () => {
  const css = read('src/index.css')
  // A `@keyframes` nested inside another is invalid CSS and is silently
  // discarded, so both splash phases must be declared at the top level.
  assert.match(css, /\n@keyframes loading-splash-enter\s*\{/)
  assert.match(css, /\n@keyframes loading-splash-exit\s*\{/)
  assert.doesNotMatch(css, /@keyframes\s+brand-spin\s*\{[\s\S]*@keyframes loading-splash/)
})

test('the splash watchdog can never trap the user on the boot/intro screen', () => {
  const splash = read('src/components/LoadingExperience.jsx')
  assert.match(splash, /export const SPLASH_STALL_NOTICE_MS/)
  assert.match(splash, /stage = null/)
  assert.match(splash, /onContinueOffline/)
  assert.match(splash, /setStalled/)
})

test('the offline escape hatch is offered from the shared auth context', () => {
  const state = read('src/lib/authContextState.jsx')
  assert.match(state, /offline: false/)
  assert.match(state, /canContinueOffline: false/)
  assert.match(state, /continueOffline:/)

  const context = read('src/lib/AuthContext.jsx')
  assert.match(context, /PROFILE_CACHE_KEY/)
  assert.match(context, /continueOffline/)
  assert.match(context, /clearCachedProfile/)
})

test('a transient session-restore failure keeps the member signed in', () => {
  const context = read('src/lib/AuthContext.jsx')
  // An invalid or expired token is still a genuine sign-out...
  assert.match(context, /if \(validationError \|\| !data\.user\) \{[\s\S]{0,80}setUser\(null\)/)
  // ...but a failed profile fetch is surfaced as the retryable state (Retry /
  // Continue offline / Sign out) so the member is never bounced back to the
  // sign-in screen — the persisted session survives until they log out.
  assert.match(context, /Signed-in session could not be restored[\s\S]{0,200}raiseAuthError\(error\)/)
  // Only an explicit sign-out (or password reset / account deletion) clears the
  // persisted profile cache.
  assert.equal((context.match(/clearCachedProfile\(\)/g) || []).length, 4)
})

test('the auth and app guards thread the offline hatch into the splash', () => {
  for (const file of ['src/components/AuthGuard.jsx', 'src/components/ProtectedRoute.jsx']) {
    const source = read(file)
    assert.match(source, /canContinueOffline/)
    assert.match(source, /onContinueOffline=\{canContinueOffline \? continueOffline : undefined\}/)
    assert.match(source, /stage="/)
  }
  // Admin verification stays fail-closed: no offline bypass of AAL2 / has_role.
  assert.doesNotMatch(read('src/components/AdminGuard.jsx'), /onContinueOffline/)
})

test('the native launch theme hands off and the splash colours are unified', () => {
  const styles = read('android/app/src/main/res/values/styles.xml')
  assert.match(styles, /postSplashScreenTheme/)
  assert.match(styles, /windowSplashScreenBackground/)
  assert.match(styles, /windowSplashScreenAnimatedIcon/)

  const colors = read('android/app/src/main/res/values/colors.xml')
  for (const token of ['colorPrimary', 'colorPrimaryDark', 'colorAccent', 'splash_background']) {
    assert.match(colors, new RegExp(`name="${token}"`))
  }

  const config = JSON.parse(read('capacitor.config.json'))
  assert.equal(config.plugins.SplashScreen.backgroundColor, '#ffffff')
  assert.equal(config.plugins.SplashScreen.launchAutoHide, true)
})

test('the pre-bundle shell matches the bright app theme instead of flashing dark', () => {
  const html = read('index.html')
  assert.match(html, /\.app-splash\s*\{[\s\S]*background:\s*#fffdf5/)
  assert.doesNotMatch(html, /background:\s*#0f172a/)
})

test('the active offline state is surfaced with a reconnect action', () => {
  const banner = read('src/components/OfflineBanner.jsx')
  assert.match(banner, /useAuth/)
  assert.match(banner, /offline/)
  assert.match(banner, /retryAuth/)
  assert.match(banner, /Reconnect/)
  assert.match(banner, /role="status"/)
  // The banner renders only after the member chose "Continue offline".
  assert.match(banner, /if \(!offline \|\| authError\) return null/)
  // Mounted once at the app level so it covers every surface.
  assert.match(read('src/App.jsx'), /<OfflineBanner \/>/)
})

test('the landing page sizes against the dynamic viewport unit', () => {
  const landing = read('src/pages/AuthLanding.jsx')
  assert.match(landing, /min-h-dvh/)
  assert.doesNotMatch(landing, /min-h-screen/)
})

test('no shipped surface falls back to the static viewport unit', () => {
  // `min-h-screen` resolves to `100vh`, which overshoots the visual viewport on
  // Android whenever the browser chrome or the soft keyboard is showing. Every
  // full-page shell sizes against `dvh` instead, so guard the whole tree rather
  // than a hand-picked list.
  const offenders = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(rel)
      else if (/\.(jsx?|css)$/.test(entry.name) && /min-h-screen/.test(read(rel))) offenders.push(rel)
    }
  }
  walk('src')
  assert.deepEqual(offenders, [], `min-h-screen found in: ${offenders.join(', ')}`)
})
