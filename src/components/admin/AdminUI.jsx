// Shared presentation primitives for the admin workspace. Every admin page is
// built from these so the panel keeps one visual language: semantic tokens only
// (so the bright light theme stays consistent), a consistent card rhythm, and
// accessible status affordances. No member component is imported here.

const PILL_TONES = {
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-primary/10 text-primary',
  // Success/warning text is the -800/-900 shade so it still clears WCAG AA on
  // the deeper per-block card tints (the -600 shades drop to ~2:1 there).
  success: 'bg-emerald-500/10 text-emerald-800',
  warning: 'bg-amber-500/10 text-amber-900',
  danger: 'bg-destructive/10 text-destructive',
}

export function AdminPill({ tone = 'neutral', children, className = '' }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${PILL_TONES[tone] || PILL_TONES.neutral} ${className}`}>
      {children}
    </span>
  )
}

export function AdminPageHeader({ eyebrow = 'Workspace operations', title, description, actions }) {
  return (
    <header className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-[0.28em] text-primary">{eyebrow}</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{title}</h1>
        {description && <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function AdminCard({ title, description, actions, children, className = '', bodyClassName = '' }) {
  return (
    <section className={`nx-card rounded-2xl border border-border bg-card text-card-foreground shadow-sm ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            {title && <h2 className="text-lg font-semibold text-foreground">{title}</h2>}
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={`px-5 py-4 ${bodyClassName}`}>{children}</div>
    </section>
  )
}

const STAT_TONES = {
  neutral: 'text-foreground',
  info: 'text-primary',
  success: 'text-emerald-800',
  warning: 'text-amber-900',
  danger: 'text-destructive',
}

export function AdminStatCard({ label, value, hint, icon: Icon, tone = 'neutral' }) {
  return (
    <div className="nx-card rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
        {Icon && <Icon className={`h-5 w-5 ${STAT_TONES[tone] || STAT_TONES.neutral}`} aria-hidden="true" />}
      </div>
      <p className={`mt-2 text-2xl font-bold ${STAT_TONES[tone] || STAT_TONES.neutral}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function AdminEmptyState({ children }) {
  return <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>
}

export function AdminNotice({ tone = 'info', role = 'status', children }) {
  const tones = {
    info: 'border-primary/30 bg-primary/10 text-foreground',
    success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800',
    warning: 'border-amber-500/30 bg-amber-500/10 text-amber-900',
    danger: 'border-destructive/30 bg-destructive/10 text-destructive',
  }
  return (
    <p role={role} className={`rounded-xl border px-3 py-2 text-sm ${tones[tone] || tones.info}`}>
      {children}
    </p>
  )
}

// A consistent "run a privileged server action" button with busy + tone states.
export function AdminActionButton({
  children,
  onClick,
  busy = false,
  disabled = false,
  tone = 'primary',
  type = 'button',
  icon: Icon,
  className = '',
}) {
  const tones = {
    primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
    outline: 'border border-border text-foreground hover:bg-muted',
    danger: 'border border-destructive/40 text-destructive hover:bg-destructive/10',
  }
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${tones[tone] || tones.primary} ${className}`}
    >
      {Icon && <Icon className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />}
      {children}
    </button>
  )
}

export function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

export function formatRelative(value, now = Date.now()) {
  if (!value) return '—'
  const then = new Date(value).getTime()
  if (Number.isNaN(then)) return '—'
  const seconds = Math.round((now - then) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}
