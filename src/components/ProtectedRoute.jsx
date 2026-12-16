import { Navigate } from 'react-router-dom'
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
  const { user, loading } = useAuth()
  const presentation = useLoadingPresentation(loading)
  const splash = presentation.visible
    ? <LoadingSplash label="Opening your conversations" exiting={presentation.exiting} />
    : null

  if (loading) {
    return splash || <LoadingSplash label="Opening your conversations" />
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
