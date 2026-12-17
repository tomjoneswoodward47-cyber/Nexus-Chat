import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import Icon from '../Icon'
import { ADMIN_NAV_ITEMS } from './AdminNav'

// Mobile-only navigation for the admin workspace. It is a bottom tab bar (not
// the member `BottomNav`) with four primary sections plus a "More" button that
// opens the remaining sections in a sheet, so all nine destinations stay one or
// two taps away without crowding the bar. Rendered below `lg`; the desktop
// sidebar covers wider viewports.
const PRIMARY_IDS = ['dashboard', 'users', 'feed', 'verification']

function isActive(pathname, path) {
  return pathname === path || pathname.startsWith(`${path}/`)
}

function TabLink({ item, active }) {
  return (
    <NavLink
      to={item.path}
      aria-current={active ? 'page' : undefined}
      className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2.5 text-[11px] font-medium transition-colors ${
        active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-x-3 top-0 h-0.5 rounded-full bg-primary transition-opacity ${active ? 'opacity-100' : 'opacity-0'}`}
      />
      <span className={`flex h-8 w-12 items-center justify-center rounded-full transition-colors ${active ? 'bg-primary/10' : 'bg-transparent'}`}>
        <Icon name={item.icon} size="md" />
      </span>
      <span className="max-w-full truncate">{item.label}</span>
    </NavLink>
  )
}

export default function AdminMobileNav() {
  const [moreOpen, setMoreOpen] = useState(false)
  const location = useLocation()
  const primary = ADMIN_NAV_ITEMS.filter((item) => PRIMARY_IDS.includes(item.id))
  const overflowActive = ADMIN_NAV_ITEMS.some(
    (item) => !PRIMARY_IDS.includes(item.id) && isActive(location.pathname, item.path),
  )

  // The sheet is a modal dialog, so Escape must be able to dismiss it.
  useEffect(() => {
    if (!moreOpen) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [moreOpen])

  return (
    <>
      {moreOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="All workspace sections">
          <button
            type="button"
            aria-label="Close section menu"
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 bg-background/70 backdrop-blur-sm"
          />
          <div className="absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-3xl border-t border-border bg-card p-4 pb-[calc(env(safe-area-inset-bottom)+5rem)] shadow-[0_-10px_40px_rgba(15,23,42,0.25)]">
            <p className="px-1 pb-3 text-xs font-semibold uppercase tracking-[0.28em] text-primary">Workspace sections</p>
            <div className="grid grid-cols-2 gap-2">
              {ADMIN_NAV_ITEMS.map((item) => {
                const active = isActive(location.pathname, item.path)
                return (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    onClick={() => setMoreOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-[60px] flex-col justify-center gap-1 rounded-2xl border px-3 py-2.5 transition ${
                      active ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    <Icon name={item.icon} size="md" />
                    <span className="text-sm font-semibold">{item.label}</span>
                  </NavLink>
                )
              })}
            </div>
          </div>
        </div>
      )}

      <nav
        role="navigation"
        aria-label="Workspace sections"
        data-admin-bottom-nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] text-foreground shadow-[0_-6px_20px_rgba(15,23,42,0.12)] backdrop-blur-xl lg:hidden"
      >
        <div className="mx-auto flex w-full max-w-3xl items-stretch justify-around px-1 sm:px-2">
          {primary.map((item) => (
            <TabLink key={item.id} item={item} active={isActive(location.pathname, item.path)} />
          ))}

          <button
            type="button"
            onClick={() => setMoreOpen((open) => !open)}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2.5 text-[11px] font-medium transition-colors ${
              overflowActive || moreOpen ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <span
              aria-hidden="true"
              className={`absolute inset-x-3 top-0 h-0.5 rounded-full bg-primary transition-opacity ${overflowActive ? 'opacity-100' : 'opacity-0'}`}
            />
            <span className={`flex h-8 w-12 items-center justify-center rounded-full transition-colors ${overflowActive || moreOpen ? 'bg-primary/10' : 'bg-transparent'}`}>
              <Icon name="more" size="md" />
            </span>
            <span className="max-w-full truncate">More</span>
          </button>
        </div>
      </nav>
    </>
  )
}
