import { NavLink } from 'react-router-dom'
import {
  Activity,
  Contact,
  Database,
  LayoutDashboard,
  Rocket,
  Rss,
  ShieldCheck,
  Users,
  Wrench,
} from 'lucide-react'

// The admin workspace owns this navigation outright. It is deliberately not
// derived from the member navigation (src/components/chat/appBottomNavState.jsx)
// and shares no component with it, so the two workspaces never advertise each
// other's routes.
export const ADMIN_NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', description: 'Operational metrics and activity', path: '/admin/dashboard', icon: LayoutDashboard },
  { id: 'schemas', label: 'DB Schemas', description: 'Author and run database scripts', path: '/admin/schemas', icon: Database },
  { id: 'deployment', label: 'Deployment', description: 'Pipeline, history and rollback', path: '/admin/deployment', icon: Rocket },
  { id: 'maintenance', label: 'DB Maintenance', description: 'Health, backup and optimisation', path: '/admin/maintenance', icon: Wrench },
  { id: 'users', label: 'Active Users', description: 'Members, roles and account controls', path: '/admin/users', icon: Users },
  { id: 'members', label: 'Members ID', description: 'Member identity records', path: '/admin/members', icon: Contact },
  { id: 'feed', label: 'Feed Management', description: 'Publish and moderate content', path: '/admin/feed', icon: Rss },
  { id: 'verification', label: 'ID Verification', description: 'KYC review queue', path: '/admin/verification', icon: ShieldCheck },
  { id: 'diagnostics', label: 'Diagnostics', description: 'Configuration and schema checks', path: '/admin/diagnostics', icon: Activity },
]

export default function AdminNav({ variant = 'sidebar', onNavigate }) {
  if (variant === 'top') {
    return (
      <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto pb-1">
        {ADMIN_NAV_ITEMS.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.id}
              to={item.path}
              onClick={onNavigate}
              className={({ isActive }) => `inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                isActive ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </NavLink>
          )
        })}
      </nav>
    )
  }

  return (
    <nav aria-label="Admin sections" className="space-y-1">
      {ADMIN_NAV_ITEMS.map((item) => {
        const Icon = item.icon
        return (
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
            <Icon className="mt-0.5 h-5 w-5 shrink-0" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{item.label}</span>
              <span className="block truncate text-xs text-muted-foreground group-hover:text-foreground/70">{item.description}</span>
            </span>
          </NavLink>
        )
      })}
    </nav>
  )
}
