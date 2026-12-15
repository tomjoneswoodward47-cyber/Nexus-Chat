import { Navigate } from 'react-router-dom'
import { useAuth } from '../lib/authContextState'
import { isAdminMode } from '../lib/adminMode'

// Guards every signed-in member (/app and its session routes). Two independent
// conditions must hold: a member session exists, and this browser is NOT in the
// dedicated admin workspace. The admin-mode marker is raised by the /admin/login
// flow, so an administrator authenticated there is permanently prevented from
// crossing into the regular application until they sign out.
export default function ProtectedRoute({ children }) {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  // Admin sessions never reach the member application.
  if (isAdminMode()) {
    return <Navigate to="/admin/dashboard" replace />
  }

  return children
}
