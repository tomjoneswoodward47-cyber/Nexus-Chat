import { useMemo } from 'react'
import { useAuth } from '../../lib/authContextState'

// Member navigation only. The admin workspace owns its navigation outright
// (src/components/admin/AdminNav.jsx) so the two never advertise each other's
// routes; there is deliberately no admin entry here.
//
// `icon` is a name resolved through the central icon registry
// (src/components/Icon.jsx), so the member nav and the admin nav draw from the
// same sizing/colour/accessibility conventions.
export const BASE_TABS = [
  { id: 'chats', label: 'Chats', icon: 'chats', path: '/app', roles: ['user', 'admin'] },
  { id: 'feeds', label: 'Feeds', icon: 'feeds', path: '/app/feeds', roles: ['user', 'admin'] },
  { id: 'notifications', label: 'Alerts', icon: 'notifications', path: '/app/notifications', roles: ['user', 'admin'] },
  { id: 'contacts', label: 'Contacts', icon: 'contacts', path: '/app/contacts', roles: ['user', 'admin'] },
  { id: 'settings', label: 'Settings', icon: 'settings', path: '/app/settings', roles: ['user', 'admin'] },
]

export function useFilteredTabs() {
  const { user } = useAuth()
  const role = user?.role || 'user'
  return useMemo(() => BASE_TABS.filter((tab) => tab.roles.includes(role)), [role])
}

export function getActiveTabFromPath(pathname) {
  if (pathname.startsWith('/app/settings')) return 'settings'
  if (pathname.startsWith('/app/contacts')) return 'contacts'
  if (pathname.startsWith('/app/notifications')) return 'notifications'
  if (pathname.startsWith('/app/feeds')) return 'feeds'
  return 'chats'
}
