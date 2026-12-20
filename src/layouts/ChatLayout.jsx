import { Suspense, useEffect, useMemo, useCallback } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import ChatSidebar from '../components/chat/ChatSidebar'
import BottomNav from '../components/chat/BottomNav'
import AmbientBackground from '../components/AmbientBackground'
import { getActiveTabFromPath } from '../components/chat/appBottomNavState'
import AppTopNav from '../components/chat/AppTopNav'
import NotificationStack from '../components/chat/NotificationStack'
import VoiceCallOverlay from '../components/chat/VoiceCallOverlay'
import ErrorBoundary from '../components/ErrorBoundary'
import SyncIndicator from '../components/SyncIndicator'
import Header from '../components/Header'
import { SystemNotificationsProvider } from '../lib/SystemNotificationsContext'
import { initializeNativeNotifications, onNativeNotificationAction } from '../lib/nativeNotifications'
import { startRealtimeListeners, stopRealtimeListeners } from '../lib/persistence'
import { useViewportInsets } from '../hooks/useViewportInsets'

export default function ChatLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  useViewportInsets()

  useEffect(() => {
    const channel = startRealtimeListeners()
    return () => stopRealtimeListeners(channel)
  }, [])

  // Keeps native notifications ready and routes a tray tap (including a cold
  // start that launched the app) into the matching chat.
  useEffect(() => {
    void initializeNativeNotifications()
    return onNativeNotificationAction(({ url }) => {
      if (url) navigate(url)
    })
  }, [navigate])

  const activeTab = useMemo(() => getActiveTabFromPath(location.pathname), [location.pathname])

  const handleTabChange = useCallback((tab) => {
    // Member routes only — the admin workspace is never reachable from here.
    const routes = {
      chats: '/app',
      feeds: '/app/feeds',
      notifications: '/app/notifications',
      contacts: '/app/contacts',
      settings: '/app/settings',
    }
    navigate(routes[tab] || '/app')
  }, [navigate])

  return (
    <SystemNotificationsProvider>
      <div className="chat-shell relative flex min-h-0 flex-col overflow-hidden bg-background">
        {/* Shared light ambient layer; out-of-flow and pointer-free so it paints
            the unified canvas without affecting layout or interactions. */}
        <AmbientBackground density="sparse" seed={13} />
        <Header showSignIn={false}>
          <AppTopNav variant="user" />
        </Header>

        <SyncIndicator />

        <div
          data-chat-layout-content
          className="flex flex-1 min-h-0 min-w-0 overflow-hidden pb-[var(--chat-bottom-offset,72px)] md:pb-0"
        >
          <div className="hidden md:flex md:w-96 flex-col bg-card border-r border-border">
            <ChatSidebar activeTab={activeTab} onTabChange={handleTabChange} />
          </div>

          <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
            <ErrorBoundary label="chat" resetKey={location.pathname}>
              {/* The routed surfaces are lazy-loaded, so a boundary here keeps the
                  sidebar and bottom navigation mounted while a route loads and
                  contains any single route's failure instead of tearing down the
                  whole shell. */}
              <Suspense
                fallback={(
                  <div className="flex flex-1 items-center justify-center" aria-busy="true">
                    <span
                      role="status"
                      aria-label="Loading"
                      className="inline-block h-8 w-8 animate-spin rounded-full border-2 border-primary/25 border-t-primary"
                    />
                  </div>
                )}
              >
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </div>
        </div>

        <BottomNav activeTab={activeTab} onTabChange={handleTabChange} />

        <NotificationStack />

        {/* Rendered here rather than per-chat so an incoming call rings on any page. */}
        <VoiceCallOverlay />
      </div>
    </SystemNotificationsProvider>
  )
}
