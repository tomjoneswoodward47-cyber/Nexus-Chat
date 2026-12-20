import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import { useAuth } from '../lib/authContextState'
import { normalizeMaintenance } from '../lib/maintenance'
import { formatExactTime } from '../lib/relativeTime'

// The screen a member sees while the operator has the app under maintenance.
// It replaces the whole /app surface (see MaintenanceGate) so there is no way
// to navigate around it until maintenance is switched off.
export default function MaintenancePage({ maintenance, onRetry }) {
  const { logout } = useAuth()

  const detail = normalizeMaintenance(maintenance)
  const title = detail.title || "We'll be right back"
  const message = detail.message
    || 'Nexus Chat is being updated. Messaging is paused for a moment — please check back shortly.'

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-10">
      <div className="pointer-events-none absolute inset-0 opacity-70" aria-hidden="true">
        <div className="absolute left-1/2 top-0 h-72 w-72 -translate-x-1/2 rounded-full bg-primary/20 blur-3xl" />
        <div className="absolute bottom-0 right-1/4 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />
      </div>

      <main className="relative z-10 w-full max-w-lg rounded-3xl border border-border bg-card p-6 text-center shadow-xl sm:p-10">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Icon name="maintenance" size="xl" />
        </div>

        <p className="mt-5 text-xs font-semibold uppercase tracking-[0.28em] text-primary">Scheduled maintenance</p>
        <h1 className="mt-2 text-2xl font-bold text-foreground sm:text-3xl">{title}</h1>
        <p className="mx-auto mt-3 max-w-md whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{message}</p>

        {detail.eta && (
          <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground">
            <Icon name="refresh" size="xs" glow={false} />
            Expected back: {detail.eta}
          </p>
        )}

        {detail.startedAt && (
          <p className="mt-3 text-xs text-muted-foreground">
            Maintenance started {formatExactTime(detail.startedAt)}
          </p>
        )}

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {onRetry && (
            <button
              onClick={onRetry}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
            >
              <Icon name="refresh" size="sm" glow={false} />
              Check again
            </button>
          )}
          <button
            onClick={() => { void logout() }}
            className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-foreground transition hover:bg-muted"
          >
            Sign out
          </button>
        </div>

        <p className="mt-6 text-xs text-muted-foreground">
          Need help? See our <Link to="/privacy" className="font-medium text-primary hover:underline">Privacy Policy</Link>.
        </p>
      </main>
    </div>
  )
}
