import { Suspense, useEffect, useMemo, useCallback, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import ChatSidebar from '../components/chat/ChatSidebar'
import ChatButton from '../components/chat/ChatButton'
import BottomNav from '../components/chat/BottomNav'
import AmbientBackground from '../components/AmbientBackground'
import { getActiveTabFromPath } from '../components/chat/appBottomNavState'
import AppTopNav from '../components/chat/AppTopNav'
import NotificationStack from '../components/chat/NotificationStack'
import VoiceCallOverlay from '../components/chat/VoiceCallOverlay'
import ErrorBoundary from '../components/ErrorBoundary'
import SyncIndicator from '../components/SyncIndicator'
import Header from '../components/Header'
import { requestNotificationPermission, showSystemNotification } from '../lib/notifications'
import { initializeNativeNotifications, onNativeNotificationAction } from '../lib/nativeNotifications'
import { startRealtimeListeners, stopRealtimeListeners } from '../lib/persistence'
import { publishMyPublicKey, applyE2EEDefaultForExistingAccount, shouldShowE2EEDefaultNotice, dismissE2EEDefaultNotice } from '../lib/crypto/e2ee'
import { syncE2EEStatus } from '../lib/persistence'
import { useTheme } from '../lib/themeContextState'
import { useViewportInsets } from '../hooks/useViewportInsets'

export default function ChatLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const [showE2eeNotice, setShowE2eeNotice] = useState(false)
  const { theme } = useTheme()
  useViewportInsets()

  // Dark mode is scoped to the member app. Putting the class on <html> (rather
  // than on a wrapper) is what makes the body, the scrollbars, the native form
  // controls (`color-scheme`) and every portalled overlay follow the theme;
  // removing it on unmount is what keeps the admin workspace, the auth screens
  // and the public pages on the bright theme they are designed for. The theme
  // toggle only exists inside this shell, so the class and the control that
  // drives it can never be out of step.
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    return () => root.classList.remove('dark')
  }, [theme])

  useEffect(() => {
    async function initNotifications() {
      const permission = await requestNotificationPermission()
      if (permission !== 'granted') {
        showSystemNotification({
          title: 'Notification permissions needed',
          preview: 'Enable browser notifications to stay informed of new messages and chat activity.',
        })
      }
    }

    initNotifications()
    applyE2EEDefaultForExistingAccount()
    // Republish the key and mirror mandatory encryption status for this device.
    void publishMyPublicKey()
      .then(() => syncE2EEStatus(true, true))
      .catch((error) => {
        console.error('Could not publish the device encryption key:', error)
        void syncE2EEStatus(true, false)
      })
    setShowE2eeNotice(shouldShowE2EEDefaultNotice())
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
      contacts: '/app/contacts',
      settings: '/app/settings',
    }
    navigate(routes[tab] || '/app')
  }, [navigate])

  return (
    <div className="chat-shell relative flex flex-col bg-background/70 overflow-hidden">
      {/* Same shared ambient layer as the auth and admin shells: out-of-flow,
          aria-hidden and pointer-events:none, so it paints the themed
          background on every member page without touching layout or focus.
          Its wash follows the active theme (see .dark .nx-ambient). */}
      <AmbientBackground density="sparse" seed={13} />
      <Header showSignIn={false} showThemeToggle>
        <AppTopNav variant="user" />
      </Header>

      <SyncIndicator />

      {showE2eeNotice && (
        <div role="status" className="flex items-start gap-3 border-b border-primary/30 bg-primary/10 px-4 py-3 text-sm text-foreground">
          <p className="flex-1">
            Text messages require end-to-end encryption on this device. Sending is blocked when encryption keys are unavailable. Your private key never leaves this device.
          </p>
          <ChatButton
            type="button"
            onClick={() => { dismissE2EEDefaultNotice(); setShowE2eeNotice(false) }}
            className="font-semibold text-primary hover:underline"
          >
            Got it
          </ChatButton>
        </div>
      )}

      <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden pb-[var(--chat-bottom-offset,72px)] md:pb-0">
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
  )
}
