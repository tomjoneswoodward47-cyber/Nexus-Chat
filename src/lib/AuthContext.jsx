import { useState, useEffect, useMemo, useCallback } from 'react'
import { AuthContext } from './authContextState'
import { formatNexusIdForDisplay, isAdminRole } from './authUtils'
import { clearAdminSession } from './adminSession'
import { terminateWorkflowSessions } from './workflowSessions'
import { AUTH_BOOTSTRAP_TIMEOUT_MS, toRetryableError, withTimeout } from './withTimeout'
import {
  getMemberProfile,
  sendWelcomeEmail,
  RECOVERY_SESSION_KEY,
  isSupabaseConfigured,
  resendEmailCode,
  startPasswordRecoveryCode,
  startSignupEmailCode,
  signInWithEmail,
  sendSecurityAlertEmail,
  signOutFromSupabase,
  supabase,
  updateAuthenticatedPassword,
  updateMemberProfile,
  verifyEmailCode as verifyEmailOtp,
  deleteAccount as deleteAccountViaApi,
} from './supabase'
import {
  completeAppwriteRecovery,
  getAppwriteProfile,
  isAppwriteAuthEnabled,
  rememberAppwriteRecoveryCode,
} from './appwrite'

// The last profile the server validated, kept only so the member can still
// enter the app when a later bootstrap fails on a *transient* timeout. It holds
// display fields only (never a token), and is cleared the moment the member
// signs out. This is what powers the splash's "Continue offline" hatch.
const PROFILE_CACHE_KEY = 'nexus:last-profile'

function readCachedProfile() {
  try {
    const raw = window.localStorage.getItem(PROFILE_CACHE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function cacheProfile(profile) {
  try {
    window.localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile))
  } catch {
    // Storage unavailable (private mode / quota): offline continue is simply not offered.
  }
}

function clearCachedProfile() {
  try {
    window.localStorage.removeItem(PROFILE_CACHE_KEY)
  } catch {
    // Ignore — there is nothing to clear if storage is unavailable.
  }
}

function normalizeUser(user) {
  const rawRole = user.role || user.user_role || user.profile_role || 'user'
  return {
    id: user.id || user.$id,
    nexusId: user.nexus_id || user.nexusId || user.member_id || user.memberId,
    nexusIdDisplay: user.nexusIdDisplay || user.memberIdDisplay || formatNexusIdForDisplay(user.nexus_id || user.nexusId || user.member_id || user.memberId),
    firstName: user.first_name || user.firstName,
    lastName: user.last_name || user.lastName,
    fullName: user.full_name || user.fullName || `${user.first_name || user.firstName || ''} ${user.last_name || user.lastName || ''}`.trim(),
    email: user.email,
    emailVerified: user.email_verified || user.emailVerified || false,
    role: isAdminRole(rawRole) ? 'admin' : rawRole,
    avatarUrl: user.avatar_url || user.avatarUrl || null,
    bio: user.bio ?? user.bioText ?? '',
    interests: user.interests || [],
    country: user.country || null,
    createdAt: user.created_at || user.createdAt || user.$createdAt
  }
}

function generateNexusId() {
  return `10${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`
}

// Context provider children are supplied by React composition, not an external prop API.
// eslint-disable-next-line react/prop-types
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  // Structured, retryable bootstrap failure. It is only raised for transient
  // problems (a stalled network / suspended WebView), so a normal "no session"
  // result still falls through to the sign-in screen instead of an error splash.
  const [authError, setAuthError] = useState(null)
  // Bumping this re-runs the bootstrap effect, which is what Retry does.
  const [bootstrapNonce, setBootstrapNonce] = useState(0)
  // True while the app runs on the cached profile because the live bootstrap
  // timed out. This is the "Continue offline" escape hatch being active.
  const [offline, setOffline] = useState(false)
  // Whether a previously validated profile is cached, so the splash knows if it
  // can safely offer "Continue offline" alongside Retry / Sign out.
  const [canContinueOffline, setCanContinueOffline] = useState(false)

  // Commits a server-validated profile: mirrors it into the offline cache and
  // returns the app to the live (online) state.
  const applyUser = useCallback((nextUser) => {
    setUser(nextUser)
    setOffline(false)
    if (nextUser) cacheProfile(nextUser)
  }, [])

  // Raises a transient, retryable bootstrap failure. It also decides whether the
  // cached profile lets us offer "Continue offline" next to Retry / Sign out.
  const raiseAuthError = useCallback((error) => {
    setAuthError(toRetryableError(error))
    setCanContinueOffline(Boolean(readCachedProfile()))
  }, [])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('nexus-chat-users')
      window.localStorage.removeItem('nexus-chat-session')
    }
    setLoading(true)
    setAuthError(null)
    if (isAppwriteAuthEnabled()) {
      let active = true
      withTimeout(getAppwriteProfile(), AUTH_BOOTSTRAP_TIMEOUT_MS, 'Session restore timed out.')
        .then((profile) => { if (active) applyUser(normalizeUser(profile)) })
        .catch((error) => {
          if (error?.code !== 401) console.error('Appwrite profile lookup failed', error)
          if (!active) return
          setUser(null)
          if (error?.code === 'timeout') raiseAuthError(error)
        })
        .finally(() => { if (active) setLoading(false) })
      return () => { active = false }
    }

    if (!isSupabaseConfigured() || !supabase) {
      setLoading(false)
      return undefined
    }

    let active = true
    const syncSession = async (session) => {
      if (!active) return
      if (!session?.user) {
        setUser(null)
        setLoading(false)
        return
      }
      try {
        const { data, error: validationError } = await withTimeout(
          supabase.auth.getUser(),
          AUTH_BOOTSTRAP_TIMEOUT_MS,
          'Session validation timed out.',
        )
        // The persisted session is genuinely invalid or expired: that is a real
        // sign-out, so fall through to the sign-in screen. A *failed* validation
        // call (thrown below) is transient and must not sign the member out.
        if (validationError || !data.user) {
          if (active) setUser(null)
          return
        }
        const profile = await withTimeout(
          getMemberProfile(data.user.id),
          AUTH_BOOTSTRAP_TIMEOUT_MS,
          'Profile lookup timed out.',
        )
        void sendWelcomeEmail()
        if (!active) return
        applyUser(normalizeUser({
          ...profile,
          email: session.user.email,
          email_verified: Boolean(session.user.email_confirmed_at),
        }))
      } catch (error) {
        // The account stays signed in: a transient failure while restoring the
        // profile must never bounce the member back to the sign-in screen (that
        // reads as the app "logging out" on every flaky cold start). Surface the
        // retryable state so the splash can offer Retry / Continue offline /
        // Sign out instead. The Supabase session is left untouched, so the next
        // launch restores it automatically until the member signs out.
        console.error('Signed-in session could not be restored', error)
        if (!active) return
        raiseAuthError(error)
      } finally {
        if (active) setLoading(false)
      }
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session?.user) sessionStorage.setItem(RECOVERY_SESSION_KEY, session.user.id)
      setTimeout(() => { void syncSession(session) }, 0)
    })
    withTimeout(supabase.auth.getSession(), AUTH_BOOTSTRAP_TIMEOUT_MS, 'Session lookup timed out.')
      .then(({ data, error }) => {
        if (error) throw error
        return syncSession(data.session)
      })
      .catch((error) => {
        console.error('Supabase session lookup failed', error)
        if (!active) return
        setUser(null)
        setLoading(false)
        if (error?.code === 'timeout') raiseAuthError(error)
      })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [bootstrapNonce, applyUser, raiseAuthError])

  // Escape hatch for a stalled bootstrap: clears the error and re-runs the
  // session restore above. Exposed to the guards so the splash can always offer
  // Retry instead of hanging.
  const retryAuth = useCallback(() => {
    setAuthError(null)
    setCanContinueOffline(false)
    setBootstrapNonce((nonce) => nonce + 1)
  }, [])

  // Restores the last server-validated display profile so a transient timeout
  // never blocks access. It only replays a profile the server already confirmed
  // earlier; it never fabricates a session from untrusted local state.
  const continueOffline = useCallback(() => {
    const cached = readCachedProfile()
    if (!cached) return
    setUser(cached)
    setAuthError(null)
    setCanContinueOffline(false)
    setOffline(true)
  }, [])

  const login = useCallback(async (email, password) => {
    if (!isSupabaseConfigured()) throw new Error('Account sign-in is not configured.')
    const { user: authUser } = await signInWithEmail(email, password)
    const profile = await getMemberProfile(authUser.id)
    void sendWelcomeEmail()
    if (!isAdminRole(profile.role)) {
      void sendSecurityAlertEmail().catch((error) => console.error('Sign-in alert email failed', error))
    }
    const sessionUser = normalizeUser({
      ...profile,
      email: authUser.email,
      email_verified: Boolean(authUser.email_confirmed_at),
    })
    applyUser(sessionUser)
    return { user: sessionUser, nexusId: sessionUser.nexusId }
  }, [applyUser])

  const verifyEmailCode = useCallback(async (email, token, purpose = 'signup') => {
    if (!isSupabaseConfigured()) throw new Error('Email verification is not configured.')
    if (isAppwriteAuthEnabled() && purpose === 'recovery') {
      rememberAppwriteRecoveryCode(token)
      return { ok: true }
    }
    const authData = await verifyEmailOtp(email, token, purpose)
    const authUser = authData?.user || authData?.session?.user
    if (!authUser && purpose !== 'recovery') {
      throw new Error('Supabase did not return a verified account.')
    }
    if (!authUser && purpose === 'recovery') {
      return { ok: true }
    }
    if (purpose === 'recovery') return { ok: true }
    const profile = await getMemberProfile(authUser.id)
    void sendWelcomeEmail()
    if (purpose === 'email' && !isAdminRole(profile.role)) {
      void sendSecurityAlertEmail().catch((error) => console.error('Sign-in alert email failed', error))
    }
    const sessionUser = normalizeUser({
      ...profile,
      email: authUser.email,
      email_verified: Boolean(authUser.email_confirmed_at),
    })
    applyUser(sessionUser)

    return sessionUser
  }, [applyUser])

  const resendVerificationCode = useCallback(async (email, purpose = 'signup') => {
    if (!isSupabaseConfigured()) throw new Error('Email verification is not configured.')
    if (isAppwriteAuthEnabled() && purpose === 'recovery') {
      await startPasswordRecoveryCode(email)
      return
    }
    await resendEmailCode(email, purpose)
  }, [])

  const logout = useCallback(async () => {
    await terminateWorkflowSessions().catch((error) => console.error('Workflow session termination failed during sign-out', error))
    await clearAdminSession()
    await signOutFromSupabase()
    // Discard the offline cache: it must never outlive the session it belongs to.
    clearCachedProfile()
    setAuthError(null)
    setCanContinueOffline(false)
    setOffline(false)
    setUser(null)
  }, [])

  const register = useCallback(async ({ email, firstName, lastName, password, country }) => {
    if (!isSupabaseConfigured()) throw new Error('Account registration is not configured.')
    const normalizedEmail = String(email || '').trim().toLowerCase()
    const normalizedFirstName = String(firstName || '').trim()
    const normalizedLastName = String(lastName || '').trim()
    const cleanPassword = String(password || '')
    if (!normalizedEmail) throw new Error('Email is required.')
    const nexusId = generateNexusId()
    await startSignupEmailCode({
      email: normalizedEmail,
      password: cleanPassword,
      firstName: normalizedFirstName,
      lastName: normalizedLastName,
      memberId: nexusId,
      country: String(country || '').trim().toUpperCase(),
    })
    return { user: null, nexusId, email: normalizedEmail, needsEmailConfirmation: true }
  }, [])

  const updateProfile = useCallback(async (updates) => {
    if (!user) return
    const profile = await updateMemberProfile(user.id, updates)
    applyUser(normalizeUser({ ...profile, email: user.email, email_verified: user.emailVerified }))
  }, [user, applyUser])

  const requestPasswordReset = useCallback(async (email) => {
    if (!isSupabaseConfigured()) throw new Error('Password recovery is not configured.')
    await startPasswordRecoveryCode(email)
    return { ok: true }
  }, [])

  const resetPassword = useCallback(async (newPassword) => {
    await terminateWorkflowSessions().catch((error) => console.error('Workflow session termination failed during password reset', error))
    if (isAppwriteAuthEnabled()) {
      await completeAppwriteRecovery(newPassword)
    } else {
      await updateAuthenticatedPassword(newPassword)
    }
    await clearAdminSession()
    await signOutFromSupabase()
    sessionStorage.removeItem(RECOVERY_SESSION_KEY)
    clearCachedProfile()
    setCanContinueOffline(false)
    setOffline(false)
    setUser(null)
    return { ok: true }
  }, [])

  // Removes the signed-in member's account and associated data, then clears the
  // local session. The delete endpoint verifies the caller server-side, so this
  // can only ever delete the account that is currently signed in.
  const deleteAccount = useCallback(async () => {
    if (!isSupabaseConfigured()) throw new Error('Account deletion is not configured.')
    await terminateWorkflowSessions().catch((error) => console.error('Workflow session termination failed during account deletion', error))
    await deleteAccountViaApi()
    await clearAdminSession()
    await signOutFromSupabase().catch(() => {})
    sessionStorage.removeItem(RECOVERY_SESSION_KEY)
    clearCachedProfile()
    setCanContinueOffline(false)
    setOffline(false)
    setUser(null)
    return { ok: true }
  }, [])

  const value = useMemo(() => ({
    user,
    loading,
    authError,
    retryAuth,
    offline,
    canContinueOffline,
    continueOffline,
    login,
    logout,
    register,
    verifyEmailCode,
    resendVerificationCode,
    updateProfile,
    requestPasswordReset,
    resetPassword,
    deleteAccount,
  }), [user, loading, authError, retryAuth, offline, canContinueOffline, continueOffline, login, logout, register, verifyEmailCode, resendVerificationCode, updateProfile, requestPasswordReset, resetPassword, deleteAccount])

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}

