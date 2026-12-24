export function LoadingSplash({
  label = 'Loading Nexus Chat',
  exiting = false,
  error = null,
  onRetry,
  onSignOut,
}) {
  // With an error the splash becomes a terminal, actionable state instead of an
  // endless spinner: it announces itself, drops aria-busy and offers the
  // Retry / Sign out escape hatches the guards wire up.
  const failed = Boolean(error)
  return (
    <div
      role={failed ? 'alert' : 'status'}
      aria-busy={!failed}
      aria-label={label}
      className={`fixed inset-0 z-[100] flex min-h-screen h-[100dvh] items-center justify-center bg-background px-6 text-foreground ${
        exiting
          ? 'motion-safe:animate-[loading-splash-exit_180ms_ease-in_forwards]'
          : 'motion-safe:animate-[loading-splash-enter_240ms_ease-out_both]'
      }`}
    >
      <div className="flex flex-col items-center text-center">
        <div className="brand-badge flex h-[76px] w-[76px] items-center justify-center rounded-[26px] bg-violet-700 p-1 shadow-[0_18px_45px_rgba(109,40,217,0.28)]">
          <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-[21px] bg-slate-950">
            <img
              src="/logo-192.png"
              alt=""
              width="192"
              height="192"
              decoding="async"
              className="h-full w-full object-cover motion-safe:animate-pulse"
            />
          </div>
        </div>
        <p className="mt-5 text-lg font-bold tracking-tight">Nexus Chat</p>
        <p className="mt-1 max-w-xs text-sm text-muted-foreground">{failed ? error.message : label}</p>
        {failed ? (
          <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="chat-button rounded-full bg-violet-700 px-5 py-2.5 text-sm font-semibold text-white shadow-[0_10px_30px_rgba(76,29,149,0.22)] transition hover:bg-violet-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Retry
              </button>
            )}
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="chat-button rounded-full border border-violet-300 bg-card px-5 py-2.5 text-sm font-semibold text-violet-800 transition hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Sign out
              </button>
            )}
          </div>
        ) : (
          <div className="mt-6 h-1 w-36 overflow-hidden rounded-full bg-violet-200" aria-hidden="true">
            <span className="block h-full w-full rounded-full bg-violet-700" />
          </div>
        )}
      </div>
    </div>
  )
}

export function SkeletonBlock({ className = '' }) {
  return <span aria-hidden="true" className={`block rounded-lg bg-muted motion-safe:animate-pulse ${className}`} />
}

export function ConversationListSkeleton({ count = 5, exiting = false }) {
  return (
    <div
      role="status"
      aria-label="Loading conversations"
      aria-busy="true"
      className={`space-y-1 px-3 py-3 ${exiting ? 'motion-safe:animate-[loading-splash-exit_180ms_ease-in_forwards]' : ''}`}
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-3 rounded-xl px-2 py-3">
          <SkeletonBlock className="h-11 w-11 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <SkeletonBlock className="h-3.5 w-2/5" />
            <SkeletonBlock className="h-3 w-4/5" />
          </div>
          <SkeletonBlock className="h-2.5 w-10 shrink-0" />
        </div>
      ))}
    </div>
  )
}

export function AdminPageSkeleton({ exiting = false }) {
  return (
    <div
      role="status"
      aria-label="Loading workspace page"
      aria-busy="true"
      className={`space-y-8 ${exiting ? 'motion-safe:animate-[loading-splash-exit_180ms_ease-in_forwards]' : ''}`}
    >
      <div className="space-y-3">
        <SkeletonBlock className="h-8 w-64 max-w-full" />
        <SkeletonBlock className="h-4 w-full max-w-2xl" />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="rounded-2xl border border-border bg-card p-5">
            <SkeletonBlock className="h-3.5 w-28" />
            <SkeletonBlock className="mt-4 h-8 w-20" />
            <SkeletonBlock className="mt-3 h-3 w-32" />
          </div>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {Array.from({ length: 2 }, (_, index) => (
          <div key={index} className="rounded-2xl border border-border bg-card p-5">
            <SkeletonBlock className="h-5 w-40" />
            <SkeletonBlock className="mt-2 h-3.5 w-56 max-w-full" />
            <div className="mt-6 space-y-4">
              {Array.from({ length: 3 }, (_, row) => (
                <div key={row} className="flex items-center gap-3">
                  <SkeletonBlock className="h-8 w-8 shrink-0 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <SkeletonBlock className="h-3.5 w-2/5" />
                    <SkeletonBlock className="h-3 w-3/5" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
