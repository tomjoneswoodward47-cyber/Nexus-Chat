import { useAuth } from '../lib/authContextState'

// Persistent, actionable notice shown while the app runs on a cached profile
// after the member chose "Continue offline" on the boot splash. Without it the
// escape hatch would silently drop the member onto stale data with no signal
// and no way back, so this makes the offline state visible and reversible.
//
// Like SyncIndicator it is fixed and out of flow, so it never shifts layout. It
// sits below the sticky header, offset by the real safe-area inset, so it cannot
// overlap the status bar on edge-to-edge devices. Reconnect re-runs the live
// bootstrap; a successful restore clears `offline` and hides the banner.
export default function OfflineBanner() {
  const { offline, authError, retryAuth } = useAuth()
  // A failed reconnect hands the screen to the actionable boot splash, so the
  // banner stands down rather than talking over it.
  if (!offline || authError) return null

  return (
    <div
      role="status"
      aria-live="polite"
      data-offline-banner="true"
      className="fixed right-4 z-[60] flex max-w-[calc(100%-2rem)] items-center gap-3 rounded-full border border-amber-500/40 bg-card/95 px-4 py-2 text-xs font-semibold text-foreground shadow-[0_8px_30px_rgb(0,0,0,0.16)] backdrop-blur-md"
      style={{ top: 'calc(4rem + var(--safe-area-top, 0px))' }}
    >
      <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500" />
      <span>Offline — showing your last synced data</span>
      <button
        type="button"
        onClick={retryAuth}
        className="shrink-0 rounded-full bg-violet-700 px-3 py-1 font-semibold text-white transition hover:bg-violet-800 active:scale-95"
      >
        Reconnect
      </button>
    </div>
  )
}
