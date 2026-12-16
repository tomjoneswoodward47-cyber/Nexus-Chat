import { Suspense } from 'react'
import { Outlet, useNavigate } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import Icon from '../components/Icon'
import AdminNav from '../components/admin/AdminNav'
import AdminMobileNav from '../components/admin/AdminMobileNav'
import AmbientBackground from '../components/AmbientBackground'
import ChatButton from '../components/chat/ChatButton'
import { IconButton } from '../components/ui/Widgets'
import { useAuth } from '../lib/authContextState'
import { useTheme } from '../hooks/useTheme'

// The dedicated admin workspace shell. It renders its own navigation and its
// own header chrome and never mounts the member Header / AppTopNav / BottomNav,
// so an admin session is visually and structurally isolated from /app.
//
// Navigation is responsive by width: a persistent sidebar from `lg` up, and a
// bottom tab bar (AdminMobileNav) below it. The same section list drives both.
export default function AdminLayout() {
  const { user, logout } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()

  const handleSignOut = async () => {
    await logout()
    navigate('/admin/login', { replace: true })
  }

  const identity = user?.fullName || user?.nexusIdDisplay || user?.email || 'Administrator'
  const secondary = user?.email || user?.nexusIdDisplay || ''

  return (
    <div className="relative min-h-screen text-foreground lg:flex">
      <AmbientBackground variant="admin" density="sparse" seed={7} />

      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-72 shrink-0 flex-col border-r border-border bg-card/80 px-4 py-5 backdrop-blur lg:flex">
        <div className="flex items-center gap-3 px-1">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 via-cyan-400 to-blue-600 p-0.5 shadow-lg shadow-blue-500/30">
            <span className="flex h-full w-full items-center justify-center rounded-[10px] bg-slate-950">
              <ShieldCheck className="h-5 w-5 text-cyan-300" />
            </span>
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold leading-tight">Nexus Admin</span>
            <span className="block truncate text-[11px] text-muted-foreground">Workspace administration</span>
          </span>
        </div>

        <div className="mt-6 flex-1 overflow-y-auto">
          <AdminNav />
        </div>

        <div className="mt-4 space-y-3 border-t border-border pt-4">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{identity}</p>
            {secondary && <p className="truncate text-xs text-muted-foreground">{secondary}</p>}
          </div>
          <div className="flex items-center gap-2">
            <ChatButton
              type="button"
              onClick={handleSignOut}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
            >
              <Icon name="logout" size="sm" />
              Sign out
            </ChatButton>
            <IconButton
              name={theme === 'dark' ? 'theme-light' : 'theme-dark'}
              label="Toggle theme"
              size="md"
              tone="outline"
              className="rounded-xl"
              onClick={toggleTheme}
            />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile header — branding and the account controls. Section
            navigation lives in the bottom tab bar, not here. */}
        <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-border bg-card/90 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 via-cyan-400 to-blue-600 p-0.5">
              <span className="flex h-full w-full items-center justify-center rounded-[7px] bg-slate-950">
                <ShieldCheck className="h-4 w-4 text-cyan-300" />
              </span>
            </span>
            <span className="truncate text-sm font-bold">Nexus Admin</span>
          </div>
          <div className="flex items-center gap-2">
            <IconButton
              name={theme === 'dark' ? 'theme-light' : 'theme-dark'}
              label="Toggle theme"
              size="md"
              tone="outline"
              className="rounded-xl"
              onClick={toggleTheme}
            />
            <IconButton
              name="sign-out"
              label="Sign out"
              size="md"
              tone="outline"
              className="rounded-xl"
              onClick={handleSignOut}
            />
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-6 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] sm:px-6 lg:px-8 lg:pb-6">
          <div className="mx-auto w-full max-w-6xl">
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-24" aria-busy="true">
                  <span
                    role="status"
                    aria-label="Loading section"
                    className="inline-block h-8 w-8 animate-spin rounded-full border-2 border-primary/25 border-t-primary"
                  />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      <AdminMobileNav />
    </div>
  )
}
