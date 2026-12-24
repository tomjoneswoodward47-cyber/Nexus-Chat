// Runtime environment diagnostics for the browser bundle (web + Capacitor APK).
//
// A misconfigured build — most commonly a missing VITE_SUPABASE_URL / anon key
// in the injected `define` block — shows up on the device as a permanent
// "verifying workspace" spinner with no on-screen explanation. These helpers
// print one clear, structured line at startup so the cause is visible in the
// dev console and in `adb logcat` (Chromium forwards console output there).
//
// Kept as its own module so src/lib/supabase.js stays free of quoted
// variable-name literals (a lint/test invariant enforced by
// tests/supabaseEnv.test.mjs).

const SUPABASE_URL_KEY = 'VITE_SUPABASE_URL'
const SUPABASE_ANON_KEY = 'VITE_SUPABASE_ANON_KEY'

function isDebugBuild(env) {
  return Boolean(env.DEV) || env.VITE_DEBUG === true || env.VITE_DEBUG === 'true'
}

// Returns a serialisable snapshot safe to log: it reports *whether* the values
// are present and the resolved host, never the key material itself.
export function describeSupabaseEnv(env = import.meta.env || {}) {
  const url = env[SUPABASE_URL_KEY] || ''
  const anonKey = env[SUPABASE_ANON_KEY] || env.VITE_SUPABASE_PUBLISHABLE_KEY || ''
  let host = null
  try {
    host = url ? new URL(url).host : null
  } catch {
    host = null
  }
  return {
    provider: env.VITE_AUTH_PROVIDER === 'appwrite' ? 'appwrite' : 'supabase',
    mode: env.MODE || 'unknown',
    production: env.PROD === true,
    urlPresent: Boolean(url),
    host,
    anonKeyPresent: Boolean(anonKey),
    configured: Boolean(url && anonKey),
  }
}

// Logs once at module load. A missing configuration is always an error (the app
// genuinely cannot work); the "ready" line is only printed in dev/debug builds
// so release logs stay clean.
export function logSupabaseEnvDiagnostics(env = import.meta.env || {}) {
  const info = describeSupabaseEnv(env)

  if (info.provider === 'appwrite') {
    if (isDebugBuild(env)) console.info('[auth] Appwrite provider selected; Supabase env is optional on this build.', info)
    return info
  }

  const missing = []
  if (!info.urlPresent) missing.push(SUPABASE_URL_KEY)
  if (!info.anonKeyPresent) missing.push(SUPABASE_ANON_KEY)

  if (missing.length) {
    console.error(
      `[auth] Missing Supabase configuration: ${missing.join(', ')}. Sign-in, session restore and every data request will fail on this build.`,
      info,
    )
    return info
  }

  if (isDebugBuild(env)) console.info('[auth] Supabase environment ready.', info)
  return info
}
