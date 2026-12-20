import { useNavigate, useLocation } from 'react-router-dom'
import Icon from '../Icon'
import { getActiveTabFromPath, useFilteredTabs } from './appBottomNavState'
import { useSystemNotifications } from '../../lib/SystemNotificationsContext'

export default function AppBottomNav({ tabs: tabsProp, activeTab: activeTabProp, onTabChange }) {
  const navigate = useNavigate()
  const location = useLocation()
  const defaultTabs = useFilteredTabs()
  const tabs = tabsProp || defaultTabs
  const activeTab = activeTabProp || getActiveTabFromPath(location.pathname)
  const { unreadCount } = useSystemNotifications()

  const handleTabClick = (tab) => {
    if (onTabChange) onTabChange(tab.id)
    navigate(tab.path)
  }

  return (
    <div
      data-chat-bottom-nav
      className="fixed inset-x-0 bottom-0 z-40 md:hidden border-t-2 border-violet-900 bg-violet-700 text-white shadow-[0_-8px_24px_rgba(76,29,149,0.24)]"
    >
      <div className="flex justify-around">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id
          const showBadge = tab.id === 'notifications' && unreadCount > 0
          return (
            <button
              key={tab.id}
              onClick={() => handleTabClick(tab)}
              className={`mx-1 flex flex-col items-center rounded-xl py-2.5 px-2 flex-1 transition ${
                isActive ? 'bg-white text-violet-800 shadow-sm' : 'text-violet-100 hover:bg-white/10 hover:text-white'
              }`}
              aria-current={isActive ? 'page' : undefined}
              aria-label={showBadge ? `${tab.label}, ${unreadCount} unread` : undefined}
            >
              <span className="relative">
                <Icon name={tab.icon} size="lg" />
                {showBadge && (
                  <span className="absolute -right-2 -top-1.5 min-w-[16px] rounded-full bg-fuchsia-500 px-1 text-center text-[10px] font-bold leading-4 text-white">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </span>
              <span className="text-xs mt-1">{tab.label}</span>
            </button>
          )
        })}
      </div>
      <div className="h-[max(env(safe-area-inset-bottom),0.75rem)] bg-violet-700" />
    </div>
  )
}
