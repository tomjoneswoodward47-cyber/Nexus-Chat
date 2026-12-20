import { useMemo } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import Icon from '../Icon'
import { getActiveTabFromPath, useFilteredTabs } from './appBottomNavState'
import { useSystemNotifications } from '../../lib/SystemNotificationsContext'

export default function AppTopNav({ className = '' }) {
  const navigate = useNavigate()
  const location = useLocation()
  const tabs = useFilteredTabs()
  const activeTab = getActiveTabFromPath(location.pathname)
  const { unreadCount } = useSystemNotifications()

  const visibleTabs = useMemo(() => tabs, [tabs])

  return (
    <nav
      role="navigation"
      aria-label="Primary"
      className={`hidden md:flex items-center gap-1 ${className}`}
    >
      {visibleTabs.map((tab) => {
        const isActive = activeTab === tab.id
        const showBadge = tab.id === 'notifications' && unreadCount > 0
        return (
          <button
            key={tab.id}
            onClick={() => navigate(tab.path)}
            className={`relative inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
              isActive
                ? 'bg-white text-violet-800 shadow-sm'
                : 'text-violet-100 hover:bg-white/10 hover:text-white'
            }`}
            aria-current={isActive ? 'page' : undefined}
            title={showBadge ? `${tab.label} (${unreadCount} unread)` : tab.label}
          >
            <Icon name={tab.icon} size="sm" />
            <span>{tab.label}</span>
            {showBadge && (
              <span className="min-w-[18px] rounded-full bg-fuchsia-500 px-1.5 text-center text-[10px] font-bold leading-[18px] text-white">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        )
      })}
    </nav>
  )
}
