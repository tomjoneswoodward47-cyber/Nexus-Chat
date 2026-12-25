import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/authContextState'
import { LoadingSplash } from './LoadingExperience'
import { useLoadingPresentation } from '../hooks/useLoadingPresentation'

export default function AuthGuard({ children }) {
  const { user, loading, authError, retryAuth, logout, canContinueOffline, continueOffline } = useAuth()
  const navigate = useNavigate()
  const presentation = useLoadingPresentation(loading)

  // Escape hatch shared by the error and loading splashes: a stalled bootstrap
  // can always be retried or abandoned instead of hanging on the spinner.
  const handleSignOut = async () => {
    await logout()
    navigate('/login', { replace: true })
  }
  const splash = presentation.visible
    ? <LoadingSplash label="Restoring your secure session" stage="Restoring session" exiting={presentation.exiting} error={authError} onRetry={retryAuth} onSignOut={handleSignOut} onContinueOffline={canContinueOffline ? continueOffline : undefined} />
    : null

  // A retryable bootstrap failure takes over with an actionable splash so the
  // screen is never stuck waiting on a request that cannot settle.
  if (authError) {
    return splash || <LoadingSplash label="Restoring your secure session" error={authError} onRetry={retryAuth} onSignOut={handleSignOut} onContinueOffline={canContinueOffline ? continueOffline : undefined} />
  }

  if (loading) {
    return splash || <LoadingSplash label="Restoring your secure session" stage="Restoring session" />
  }

  // If user is authenticated, redirect to appropriate dashboard
  if (user) {
    if (presentation.visible) return splash
    return <Navigate to={user.role === 'admin' ? '/admin' : '/app'} replace />
  }

  // Allow unauthenticated users to access auth pages
  return <>{children}{splash}</>
}
