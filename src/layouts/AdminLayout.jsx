import { Suspense, useState } from 'react'
import { Outlet, useNavigate } from 'react-router-dom'
import { LogOut, Menu, Moon, ShieldCheck, Sun, X } from 'lucide-react'
import AdminNav from '../components/admin/AdminNav'
import ChatButton from '../components/chat/ChatButton'
import { useAuth } from '../lib/authContextState'
import { useTheme } from '../hooks/useTheme'

// The dedicated admin workspace shell. It renders its own navigation and its
// own header chrome and never mounts the member Header / AppTopNav / BottomNav,
// so an admin session is visually and structurally isolated from /app.
export default function AdminLayout() {
  const { user, logout } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)

  const closeMenu = () => setMenuOpen(false)

  const handleSignOut = async () => {
    closeMenu()
    await logout()
    navigate('/admin/login', { replace: true })
  }

  const identity = user?.fullName || user?.nexusIdDisplay || user?.email || 'Administrator'
  const secondary = user?.email || user?.nexusIdDisplay || ''

  return (
    <div className="min-h-screen bg-background text-foreground lg:flex">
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
          <AdminNav variant="sidebar" />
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
              <LogOut className="h-4 w-4" /> Sign out
            </ChatButton>
            <ChatButton
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-border text-foreground hover:bg-muted"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </ChatButton>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile header */}
        <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-border bg-card/90 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 via-cyan-400 to-blue-600 p-0.5">
              <span className="flex h-full w-full items-center justify-center rounded-[7px] bg-slate-950">
                <ShieldCheck className="h-4 w-4 text-cyan-300" />
              </span>
            </span>
            <span className="truncate text-sm font-bold">Nexus Admin</span>
          </div>
          <ChatButton
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label={menuOpen ? 'Close admin navigation' : 'Open admin navigation'}
            aria-expanded={menuOpen}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-border text-foreground hover:bg-muted"
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </ChatButton>
        </header>

        {menuOpen && (
          <div className="border-b border-border bg-card px-4 py-3 lg:hidden">
            <AdminNav variant="sidebar" onNavigate={closeMenu} />
            <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
              <ChatButton
                type="button"
                onClick={handleSignOut}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                <LogOut className="h-4 w-4" /> Sign out
              </ChatButton>
              <ChatButton
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-border text-foreground hover:bg-muted"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </ChatButton>
            </div>
          </div>
        )}

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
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
    </div>
  )
}
