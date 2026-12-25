import { useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/authContextState'
import { supabase } from '../lib/supabase'
import { isAppwriteAuthEnabled } from '../lib/appwrite'
import { establishAdminSession } from '../lib/adminSession'
import { markAdminMode } from '../lib/adminMode'
import { LoadingSplash } from './LoadingExperience'
import { useLoadingPresentation } from '../hooks/useLoadingPresentation'
import { WORKSPACE_VERIFY_TIMEOUT_MS, toRetryableError, withTimeout } from '../lib/withTimeout'

// Admin access and AAL2 are re-confirmed on every visit; the cached role is only
// a first filter. The signed server cookie is refreshed for the middleware gate.
export default function AdminGuard({ children }) {
  const { user, loading, authError, retryAuth, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [verified, setVerified] = useState(null)
  // A stalled MFA/RPC check (or a failed session restore) is captured here so the
  // splash can never sit on "Verifying workspace access" forever.
  const [verifyError, setVerifyError] = useState(null)
  // Bumping this re-runs the verification effect, which is what Retry does.
  const [verifyNonce, setVerifyNonce] = useState(0)

  const activeError = authError || verifyError
  const handleRetry = () => {
    retryAuth()
    setVerifyError(null)
    setVerifyNonce((nonce) => nonce + 1)
  }
  const handleSignOut = async () => {
    await logout()
    navigate('/admin/login', { replace: true })
  }

  const pending = loading || verified !== true
  const presentation = useLoadingPresentation(pending)
  // Admin verification is fail-closed: the splash offers Retry / Sign out but
  // never an offline bypass, since continuing would skip the AAL2 + has_role
  // server checks that gate the workspace.
  const splash = presentation.visible
    ? <LoadingSplash label="Verifying workspace access" stage="Workspace check" exiting={presentation.exiting} error={activeError} onRetry={handleRetry} onSignOut={handleSignOut} />
    : null

  useEffect(() => {
    let active = true
    if (!user?.id || user.role !== 'admin' || (!supabase && !isAppwriteAuthEnabled())) { setVerified(false); return undefined }
    setVerified(null)
    setVerifyError(null)
    // The MFA level lookup and the `has_role` RPC are raced against an explicit
    // deadline: a suspended WebView or an unanswered request rejects with a
    // `timeout` error instead of leaving `verified === null` (and the splash up)
    // indefinitely.
    const verify = isAppwriteAuthEnabled()
      ? Promise.resolve(false)
      : withTimeout(
        (async () => {
          const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
          if (assuranceError) throw assuranceError
          if (assurance?.currentLevel !== 'aal2') return false
          const { data, error } = await supabase.rpc('has_role', { _user_id: user.id, _role: 'admin' })
          if (error) throw error
          return data === true
        })(),
        WORKSPACE_VERIFY_TIMEOUT_MS,
        'Workspace verification timed out.',
      )
    verify.then((isAdmin) => {
      if (!active) return
      setVerified(isAdmin)
      // Entering the admin workspace locks the member application out of this
      // browser until sign-out, and keeps the signed cookie (and therefore the
      // server-side gate) alive.
      if (isAdmin) {
        markAdminMode()
        establishAdminSession()
      }
    }).catch((error) => {
      if (!active) return
      setVerifyError(toRetryableError(error, 'Workspace verification timed out. Check your connection and try again.'))
    })
    return () => { active = false }
  }, [user?.id, user?.role, verifyNonce])

  // An actionable error splash always wins: it keeps the workspace usable even
  // when the session restore or the MFA/RPC check cannot complete.
  if (activeError) {
    return splash || <LoadingSplash label="Verifying workspace access" error={activeError} onRetry={handleRetry} onSignOut={handleSignOut} />
  }
  if (!loading && !user) {
    if (presentation.visible) return splash
    return <Navigate to="/admin/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  }
  if (!loading && user && user.role !== 'admin') {
    if (presentation.visible) return splash
    return <Navigate to="/app" replace />
  }
  if (verified === false && !loading) {
    if (presentation.visible) return splash
    return user?.role === 'admin'
      ? <Navigate to="/admin/login" replace state={{ from: `${location.pathname}${location.search}` }} />
      : <Navigate to="/app" replace />
  }

  if (pending) return splash || <LoadingSplash label="Verifying workspace access" />

  return <>{children}{splash}</>
}
