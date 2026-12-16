import { useEffect, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../lib/authContextState'
import { supabase } from '../lib/supabase'
import { isAppwriteAuthEnabled } from '../lib/appwrite'
import { establishAdminSession } from '../lib/adminSession'
import { markAdminMode } from '../lib/adminMode'
import { LoadingSplash } from './LoadingExperience'
import { useLoadingPresentation } from '../hooks/useLoadingPresentation'

// Admin access and AAL2 are re-confirmed on every visit; the cached role is only
// a first filter. The signed server cookie is refreshed for the middleware gate.
export default function AdminGuard({ children }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  const [verified, setVerified] = useState(null)
  const pending = loading || verified !== true
  const presentation = useLoadingPresentation(pending)
  const splash = presentation.visible
    ? <LoadingSplash label="Verifying administrator access" exiting={presentation.exiting} />
    : null

  useEffect(() => {
    let active = true
    if (!user?.id || user.role !== 'admin' || (!supabase && !isAppwriteAuthEnabled())) { setVerified(false); return undefined }
    setVerified(null)
    const verify = isAppwriteAuthEnabled()
      ? Promise.resolve(false)
      : (async () => {
        const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
        if (assuranceError) throw assuranceError
        if (assurance?.currentLevel !== 'aal2') return false
        const { data, error } = await supabase.rpc('has_role', { _user_id: user.id, _role: 'admin' })
        if (error) throw error
        return data === true
      })()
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
    }).catch(() => { if (active) setVerified(false) })
    return () => { active = false }
  }, [user?.id, user?.role])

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

  if (pending) return splash || <LoadingSplash label="Verifying administrator access" />

  return <>{children}{splash}</>
}
