import { createClient } from '@supabase/supabase-js'
import { appwriteAccount, appwriteData, createAppwriteRecovery, isAppwriteAuthEnabled, signOutFromAppwrite } from './appwrite.js'
import { logSupabaseEnvDiagnostics } from './envDiagnostics.js'

const env = import.meta.env || {}
const supabaseUrl = env.VITE_SUPABASE_URL || ''
const supabaseAnonKey = env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || ''
const appwriteSelected = env.VITE_AUTH_PROVIDER === 'appwrite'

export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: !appwriteSelected,
        autoRefreshToken: !appwriteSelected,
        detectSessionInUrl: false,
      },
    })
  : null

// Report the resolved build configuration once, at startup. A missing URL/key
// is the usual cause of a blank "verifying workspace" screen on the device, and
// this line makes it visible in the dev console and in `adb logcat`.
export const SUPABASE_ENV = logSupabaseEnvDiagnostics(env)

export function isSupabaseConfigured() {
  return isAppwriteAuthEnabled() || Boolean(supabase && supabaseUrl && supabaseAnonKey)
}

const normalizeEmail = (email) => String(email || '').trim().toLowerCase()
export const RECOVERY_SESSION_KEY = 'nexus-recovery-user'
// The server issues and checks a fixed four-digit numeric code; the client only
// forwards it, so the same pattern gates both sides.
const OTP_CODE_PATTERN = /^\d{4}$/

function normalizePurpose(value) {
  return ['signup', 'recovery', 'email'].includes(value) ? value : 'signup'
}

function throwEmailCodeError(body, fallback) {
  const error = new Error(body?.error || fallback)
  if (body?.verificationPending) error.verificationPending = true
  if (body?.code) error.code = body.code
  // A rate-limit reply carries the server's cooldown so the UI can count down
  // instead of guessing or leaving the button looking broken.
  if (Number.isFinite(body?.retryAfterSeconds)) error.retryAfterSeconds = Number(body.retryAfterSeconds)
  throw error
}

async function invokeEmailCodeViaApi(payload) {
  if (import.meta.env.DEV) {
    return { status: 405, ok: false, body: null }
  }
  const response = await fetch('/api/auth/email-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  })
  let body = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  return { status: response.status, ok: response.ok, body }
}

async function invokeEmailCode(payload) {
  let apiResult = null
  try {
    apiResult = await invokeEmailCodeViaApi(payload)
  } catch {
    apiResult = null
  }

  if (apiResult?.ok && !apiResult.body?.error) {
    return apiResult.body || { ok: true }
  }

  const apiStatus = apiResult?.status
  if (apiResult && [400, 429].includes(apiStatus)) {
    throwEmailCodeError(apiResult.body, 'Could not send a verification code.')
  }

  // A 502 from `verify` means the code checked out but minting the session
  // failed, so the code has already been consumed. Replaying it against the
  // Edge Function would find nothing and report a misleading "code is no longer
  // valid", so verify only falls back when the API never handled the request.
  const fallbackStatuses = payload.action === 'verify'
    ? [401, 403, 404, 405, 501, 503]
    : [401, 403, 404, 405, 501, 502, 503]
  const shouldFallback = !apiResult || fallbackStatuses.includes(apiStatus)
  if (!shouldFallback) {
    throwEmailCodeError(apiResult?.body, 'Could not send a verification code.')
  }

  if (!supabase) throwEmailCodeError(apiResult?.body, 'Email verification is not configured.')

  const { data, error } = await supabase.functions.invoke('email-code', { body: payload })
  if (error) {
    let details = error.message
    let verificationPending = false
    let code = ''
    try {
      if (error.context instanceof Response) {
        const body = await error.context.json()
        if (body?.error) details = body.error
        verificationPending = Boolean(body?.verificationPending)
        if (body?.code) code = body.code
      }
    } catch {
      // Keep the original error message when the response is not JSON.
    }
    throwEmailCodeError({ error: details, verificationPending, code }, details)
  }
  if (data?.error) throwEmailCodeError(data, data.error)
  return data
}

export async function startSignupEmailCode({ email, password, firstName, lastName, memberId, country }) {
  if (!supabase) throw new Error('Account registration is not configured.')
  await invokeEmailCode({
    action: 'signup',
    purpose: 'signup',
    email: normalizeEmail(email),
    password,
    firstName,
    lastName,
    memberId,
    // A locale hint; the server geolocates the request IP and prefers that code
    // when it can, this is only a fallback for hosts without IP geolocation.
    country: String(country || '').trim().toUpperCase(),
  })
  return { ok: true }
}

export async function startSignInEmailCode(email) {
  if (!supabase) throw new Error('Email sign-in is not configured.')
  await invokeEmailCode({
    action: 'email',
    purpose: 'email',
    email: normalizeEmail(email),
  })
  return { ok: true }
}

// The code is checked by the server, which then hands back a finished Supabase
// session. The browser never sees a Supabase OTP, and a wrong code never mints
// a session, so verification and sign-in are a single trusted round trip.
export async function verifyEmailCode(email, token, purpose = 'signup') {
  if (!supabase) throw new Error('Email verification is not configured.')
  const normalizedPurpose = normalizePurpose(purpose)
  const normalized = normalizeEmail(email)
  const code = String(token || '').replace(/\D/g, '')
  if (!OTP_CODE_PATTERN.test(code)) throw new Error('Enter the 4-digit code from your email.')

  const result = await invokeEmailCode({
    action: 'verify',
    purpose: normalizedPurpose,
    email: normalized,
    code,
  })
  const accessToken = result?.access_token
  const refreshToken = result?.refresh_token
  if (!accessToken || !refreshToken) {
    throw new Error('Verification did not establish an account session. Request a fresh code.')
  }

  const { data, error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  })
  if (error) throw error
  if (!data?.session || !data?.user) {
    throw new Error('Verification did not establish an account session. Request a fresh code.')
  }
  if (normalizedPurpose === 'recovery') sessionStorage.setItem(RECOVERY_SESSION_KEY, data.user.id)
  return data
}

export async function resendEmailCode(email, purpose = 'signup') {
  if (!supabase) throw new Error('Email verification is not configured.')
  await invokeEmailCode({
    action: 'resend',
    purpose: normalizePurpose(purpose),
    email: normalizeEmail(email),
  })
  return { ok: true }
}

export async function sendWelcomeEmail() {
  if (!supabase || isAppwriteAuthEnabled()) return
  const { error } = await supabase.functions.invoke('welcome-email', { body: {} })
  if (error) {
    const details = error.context instanceof Response ? await error.context.text() : error.message
    console.error('Welcome email delivery:', details)
  }
}

async function sendSystemEmail(action, payload = {}) {
  if (!supabase) throw new Error('System email delivery is not configured.')
  const { data, error } = await supabase.functions.invoke('system-email', { body: { action, ...payload } })
  if (!error && !data?.error) return data

  const status = error?.context instanceof Response ? error.context.status : 0
  const requestFailedBeforeResponse = !error?.context
  const isWebRuntime = typeof window !== 'undefined' && ['http:', 'https:'].includes(window.location.protocol)
  if (isWebRuntime && (requestFailedBeforeResponse || [404, 503].includes(status))) {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession()
    if (sessionError) throw sessionError
    if (!session?.access_token) throw new Error('Sign in required to send this notification.')

    const response = await fetch('/api/notifications/system-email', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      credentials: 'same-origin',
      body: JSON.stringify({ action, ...payload }),
    })
    let result
    try {
      result = await response.json()
    } catch {
      throw new Error(`System email delivery returned HTTP ${response.status}.`)
    }
    if (!response.ok) throw new Error(result?.error || 'System email delivery failed.')
    return result
  }

  let detail = data?.error || error?.message || 'System email delivery failed.'
  if (error?.context instanceof Response) {
    try {
      const body = await error.context.clone().json()
      detail = body?.error || detail
    } catch {
      // Keep the SDK error when the function response is not JSON.
    }
  }
  throw new Error(detail)
}

export async function sendSecurityAlertEmail() {
  if (isAppwriteAuthEnabled()) {
    const result = await appwriteData('security.alert.send')
    if (result?.emailNotificationSent !== true) {
      throw new Error('The sign-in alert email could not be delivered.')
    }
    return result
  }
  return sendSystemEmail('security-alert')
}

export async function sendIdentityReviewEmail(verificationId) {
  if (isAppwriteAuthEnabled()) {
    const result = await appwriteData('verification.admin.notify', { id: verificationId })
    if (result?.emailNotificationSent !== true) {
      throw new Error('The identity review status email could not be delivered.')
    }
    return result
  }
  return sendSystemEmail('identity-review', { verificationId })
}

export async function signInWithEmail(email, password) {
  if (isAppwriteAuthEnabled()) {
    await appwriteAccount.createEmailPasswordSession(String(email || '').trim().toLowerCase(), password)
    const account = await appwriteAccount.get()
    if (!account.emailVerification) throw new Error('Verify your email before signing in.')
    const { profile } = await appwriteData('profile.get')
    return {
      user: { ...profile, email: account.email, email_confirmed_at: account.emailVerification ? new Date().toISOString() : null },
    }
  }
  if (!supabase) throw new Error('Supabase Auth is not configured.')
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(email || '').trim().toLowerCase(),
    password,
  })
  if (error) throw error
  return data
}

export async function signOutFromSupabase() {
  if (isAppwriteAuthEnabled()) {
    await signOutFromAppwrite()
    return
  }
  if (!supabase) return
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export async function startPasswordRecoveryCode(email) {
  if (isAppwriteAuthEnabled()) {
    const result = await createAppwriteRecovery(String(email || '').trim().toLowerCase())
    try {
      sessionStorage.setItem('nexus-appwrite-recovery-user-id', result.userId)
    } catch {
      throw new Error('Recovery could not be prepared in this browser. Enable session storage and try again.')
    }
    return result
  }
  if (!supabase) throw new Error('Password recovery is not configured.')
  await invokeEmailCode({ action: 'recovery', purpose: 'recovery', email: normalizeEmail(email) })
  return { ok: true }
}

export async function updateAuthenticatedPassword(password) {
  if (isAppwriteAuthEnabled()) {
    if (!appwriteAccount) throw new Error('Appwrite Auth is not configured.')
    const { code } = await appwriteAccount.updatePassword(password)
    if (code) throw new Error('Password update was not confirmed.')
    return { user: await appwriteAccount.get() }
  }
  if (!supabase) throw new Error('Supabase Auth is not configured.')
  const { data, error } = await supabase.auth.updateUser({ password })
  if (error) throw error
  return data
}

export async function getMemberProfile(userId) {
  if (isAppwriteAuthEnabled()) {
    const { profile } = await appwriteData('profile.get')
    return profile
  }
  if (!supabase) throw new Error('Supabase Auth is not configured.')
  const { data, error } = await supabase
    .from('members')
    .select('id, member_id, first_name, last_name, full_name, avatar_url, bio, interests, country, created_at')
    .eq('id', userId)
    .single()
  if (error) throw error
  const { data: isAdmin } = await supabase.rpc('has_role', { _user_id: userId, _role: 'admin' })
  return { ...data, role: isAdmin ? 'admin' : 'user' }
}

export async function findMemberByNexusId(nexusId) {
  if (isAppwriteAuthEnabled()) {
    const normalizedId = String(nexusId || '').replace(/\D/g, '')
    if (!/^10\d{8}$/.test(normalizedId)) return null
    const { member } = await appwriteData('directory.lookup', { memberId: normalizedId })
    if (!member) return null
    return {
      id: member.id,
      nexusId: member.member_id,
      nexusIdDisplay: formatMemberId(member.member_id),
      firstName: member.first_name,
      lastName: member.last_name,
      fullName: member.full_name,
      avatarUrl: member.avatar_url || null,
    }
  }
  if (!supabase) throw new Error('Supabase Auth is not configured.')
  const normalizedId = String(nexusId || '').replace(/\D/g, '')
  if (!/^10\d{8}$/.test(normalizedId)) return null

  const { data, error } = await supabase.rpc('lookup_member_by_nexus_id', {
    p_member_id: normalizedId,
  })
  if (error) {
    if (error.code === 'PGRST202' || String(error.message || '').includes('lookup_member_by_nexus_id')) {
      throw new Error('Recipient lookup migration is not installed. A workspace operator must run the reviewed Supabase migrations first.')
    }
    throw error
  }
  const member = Array.isArray(data) ? data[0] : data
  if (!member) return null
  return {
    id: member.id,
    nexusId: member.member_id,
    nexusIdDisplay: formatMemberId(member.member_id),
    firstName: member.first_name,
    lastName: member.last_name,
    fullName: member.full_name,
    avatarUrl: member.avatar_url || null,
  }
}

function formatMemberId(value) {
  const digits = String(value || '').replace(/\D/g, '')
  return digits.length === 10 ? `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}` : digits
}

export async function updateMemberProfile(userId, updates) {
  if (isAppwriteAuthEnabled()) {
    const { profile } = await appwriteData('profile.update', { updates })
    return profile
  }
  if (!supabase) throw new Error('Supabase Auth is not configured.')
  const profileUpdates = {}
  if (updates.firstName !== undefined) profileUpdates.first_name = updates.firstName
  if (updates.lastName !== undefined) profileUpdates.last_name = updates.lastName
  if (updates.fullName !== undefined) profileUpdates.full_name = updates.fullName
  if (updates.avatarUrl !== undefined) profileUpdates.avatar_url = updates.avatarUrl
  if (updates.bio !== undefined) profileUpdates.bio = updates.bio
  if (updates.interests !== undefined) profileUpdates.interests = updates.interests

  const { data, error } = await supabase
    .from('members')
    .update(profileUpdates)
    .eq('id', userId)
    .select('id, member_id, first_name, last_name, full_name, avatar_url, bio, interests, country, created_at')
    .single()
  if (error) throw error
  const { data: isAdmin } = await supabase.rpc('has_role', { _user_id: userId, _role: 'admin' })
  return { ...data, role: isAdmin ? 'admin' : 'user' }
}

// Deletes the signed-in member's account and associated data. The server
// verifies the caller's session before removing anything, so the browser can
// never delete an account it does not own.
export async function deleteAccount() {
  if (isAppwriteAuthEnabled()) {
    throw new Error('Account deletion is not available for this sign-in method.')
  }
  if (!supabase) throw new Error('Account services are not configured.')
  const { error } = await supabase.functions.invoke('delete-account', { method: 'POST', body: {} })
  if (error) {
    let details = error.message
    try {
      if (error.context instanceof Response) {
        const body = await error.context.json()
        if (body?.error) details = body.error
      }
    } catch {
      // Keep the original message when the response is not JSON.
    }
    throw new Error(details || 'Your account could not be deleted.')
  }
}

export function getSupabaseConfig() {
  return {
    url: supabaseUrl,
    anonKey: supabaseAnonKey,
    configured: isSupabaseConfigured(),
  }
}
