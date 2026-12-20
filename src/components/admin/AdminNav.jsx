import { NavLink } from 'react-router-dom'
import Icon from '../Icon'

// The admin workspace owns this navigation outright. It is deliberately not
// derived from the member navigation (src/components/chat/appBottomNavState.jsx)
// and shares no component with it, so the two workspaces never advertise each
// other's routes. Icons are registry names (src/components/Icon.jsx), resolved
// here and in the mobile tab bar.
export const ADMIN_NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', description: 'Operational metrics and activity', path: '/admin/dashboard', icon: 'dashboard' },
  { id: 'schemas', label: 'DB Schemas', description: 'Author and run database scripts', path: '/admin/schemas', icon: 'schemas' },
  { id: 'deployment', label: 'Deployment', description: 'Pipeline, history and rollback', path: '/admin/deployment', icon: 'deployment' },
  { id: 'maintenance', label: 'DB Maintenance', description: 'Health, backup and optimisation', path: '/admin/maintenance', icon: 'maintenance' },
  { id: 'users', label: 'Active Users', description: 'Members, roles and account controls', path: '/admin/users', icon: 'users' },
  { id: 'members', label: 'Members ID', description: 'Member identity records', path: '/admin/members', icon: 'members' },
  { id: 'feed', label: 'Feed Management', description: 'Publish and moderate content', path: '/admin/feed', icon: 'feed' },
  { id: 'notifications', label: 'Notifications', description: 'Publish system announcements', path: '/admin/notifications', icon: 'notifications' },
  { id: 'verification', label: 'ID Verification', description: 'KYC review queue', path: '/admin/verification', icon: 'verification' },
  { id: 'diagnostics', label: 'Diagnostics', description: 'Configuration and schema checks', path: '/admin/diagnostics', icon: 'diagnostics' },
]

// The desktop sidebar list. Mobile viewports use the bottom tab bar
// (src/components/admin/AdminMobileNav.jsx) instead of this.
export default function AdminNav({ onNavigate }) {
  return (
    <nav aria-label="Workspace sections" className="space-y-1">
      {ADMIN_NAV_ITEMS.map((item) => (
        <NavLink
          key={item.id}
          to={item.path}
          onClick={onNavigate}
          title={item.description}
          className={({ isActive }) => `group flex items-start gap-3 rounded-xl px-3 py-2.5 transition ${
            isActive
              ? 'bg-primary/10 text-primary shadow-sm ring-1 ring-primary/20'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <Icon name={item.icon} size="md" className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{item.label}</span>
            <span className="block truncate text-xs text-muted-foreground group-hover:text-foreground/70">{item.description}</span>
          </span>
        </NavLink>
      ))}
    </nav>
  )
}
