import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/authContextState'
import { isAdminMode } from '../lib/adminMode'
import { LoadingSplash } from './LoadingExperience'
import { useLoadingPresentation } from '../hooks/useLoadingPresentation'

// Guards every signed-in member (/app and its session routes). Two independent
// conditions must hold: a member session exists, and this browser is NOT in the
// dedicated admin workspace. The admin-mode marker is raised by the /admin/login
// flow, so an administrator authenticated there is permanently prevented from
// crossing into the regular application until they sign out.
export default function ProtectedRoute({ children }) {
  const { user, loading, authError, retryAuth, logout, canContinueOffline, continueOffline } = useAuth()
  const navigate = useNavigate()
  const presentation = useLoadingPresentation(loading)

  const handleSignOut = async () => {
    await logout()
    navigate('/login', { replace: true })
  }
  const splash = presentation.visible
    ? <LoadingSplash label="Opening your conversations" stage="Loading conversations" exiting={presentation.exiting} error={authError} onRetry={retryAuth} onSignOut={handleSignOut} onContinueOffline={canContinueOffline ? continueOffline : undefined} />
    : null

  // Never leave the member stuck: a failed session restore shows the actionable
  // Retry / Sign out splash rather than an endless spinner.
  if (authError) {
    return splash || <LoadingSplash label="Opening your conversations" error={authError} onRetry={retryAuth} onSignOut={handleSignOut} onContinueOffline={canContinueOffline ? continueOffline : undefined} />
  }

  if (loading) {
    return splash || <LoadingSplash label="Opening your conversations" stage="Loading conversations" />
  }

  if (!user) {
    return presentation.visible ? splash : <Navigate to="/login" replace />
  }

  // Admin sessions never reach the member application.
  if (isAdminMode()) {
    return presentation.visible ? splash : <Navigate to="/admin/dashboard" replace />
  }

  return <>{children}{splash}</>
}
