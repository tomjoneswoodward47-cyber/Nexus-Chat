import { useMemo } from 'react'
import { ListChecks, ShieldCheck } from 'lucide-react'
import DownloadDropdown from '../../DownloadDropdown'
import { GITHUB_REPO, SIDELOAD_STEPS } from '../../../lib/downloadMirrors'
import { currentAppVersion } from '../../../lib/appUpdate'

// In-app "Download & mirrors" screen. Reuses the shared DownloadDropdown so the
// list of sources matches the public /download page exactly, and adds the
// sideloading steps a user needs after tapping through to a package.
export default function DownloadMirrorsSettings() {
  const version = useMemo(() => currentAppVersion(), [])

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Nexus Chat is free and open source. Every source below installs the same signed app; pick
        whichever you prefer.
      </p>

      <DownloadDropdown platform="android" label="Choose a download source" className="w-full" />

      <div className="rounded-2xl border border-border bg-muted/30 p-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ListChecks className="h-4 w-4 text-primary" />
          Installing on Android
        </p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-6 text-muted-foreground">
          {SIDELOAD_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-primary" />
        <span>
          Releases are published to <span className="font-medium text-foreground">{GITHUB_REPO}</span>.
          {version ? ` You are running version ${version}.` : ''}
        </span>
      </p>
    </div>
  )
}
