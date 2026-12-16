import { Navigate } from 'react-router-dom'
import { useAuth } from '../lib/authContextState'
import { LoadingSplash } from './LoadingExperience'
import { useLoadingPresentation } from '../hooks/useLoadingPresentation'

export default function AuthGuard({ children }) {
  const { user, loading } = useAuth()
  const presentation = useLoadingPresentation(loading)
  const splash = presentation.visible
    ? <LoadingSplash label="Restoring your secure session" exiting={presentation.exiting} />
    : null

  if (loading) {
    return splash || <LoadingSplash label="Restoring your secure session" />
  }

  // If user is authenticated, redirect to appropriate dashboard
  if (user) {
    if (presentation.visible) return splash
    return <Navigate to={user.role === 'admin' ? '/admin' : '/app'} replace />
  }

  // Allow unauthenticated users to access auth pages
  return <>{children}{splash}</>
}
