import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Download, ExternalLink, Info, LoaderCircle, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react'
import { checkForUpdate, currentAppVersion, fetchChecksum, resolveRepoId } from '../../../lib/appUpdate'

// In-app "App version" screen. It shows the version this install is running and
// checks the GitHub Release channel for a newer one. Unlike the native-only
// update prompt it renders on the web too, so anyone can see which version they
// have, what changed in the next one, and where to download it.

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function AppVersionSettings() {
  const [version] = useState(() => currentAppVersion())
  const [status, setStatus] = useState('idle')
  const [release, setRelease] = useState(null)
  const [message, setMessage] = useState('')
  const [checksum, setChecksum] = useState('')
  const repo = resolveRepoId()

  const runCheck = useCallback(async () => {
    setStatus('checking')
    setMessage('')
    setChecksum('')
    const result = await checkForUpdate({ currentVersion: version })
    if (!result.release) {
      setRelease(null)
      setStatus('error')
      setMessage(result.message || 'The update check could not run.')
      return
    }
    setRelease(result.release)
    if (result.reason === 'prerelease') {
      setStatus('prerelease')
      return
    }
    if (result.reason === 'unknown-version') {
      setStatus('unknown')
      return
    }
    setStatus(result.updateAvailable ? 'available' : 'up-to-date')
  }, [version])

  useEffect(() => {
    runCheck()
  }, [runCheck])

  // The published `.apk.sha256` sidecar is fetched lazily so the offered update
  // can show its hash before the user downloads it.
  useEffect(() => {
    if (status !== 'available' || !release) return undefined
    let active = true
    fetchChecksum({ release }).then((value) => {
      if (active) setChecksum(value || '')
    })
    return () => {
      active = false
    }
  }, [status, release])

  const busy = status === 'checking'
  const downloadUrl = release?.apkUrl || release?.htmlUrl || ''
  const publishedAt = formatDate(release?.publishedAt)
  const size = formatSize(release?.apkSize)

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-muted/30 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Current version</p>
            <p className="mt-1 text-2xl font-bold text-foreground">
              {version ? `v${version}` : 'Unknown'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {version
                ? 'The version baked into this build.'
                : 'This build does not embed a version, so updates cannot be compared.'}
            </p>
          </div>
          <Sparkles className="h-6 w-6 flex-shrink-0 text-primary" />
        </div>
        <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-primary" />
          <span>
            Distributed through GitHub Releases (<span className="font-medium text-foreground">{repo}</span>). Every
            release is a signed APK with a published SHA-256 checksum.
          </span>
        </p>
        <button
          type="button"
          onClick={runCheck}
          disabled={busy}
          className="mt-4 inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-primary hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Check for updates
        </button>
      </div>

      {status === 'checking' && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin text-primary" /> Checking the release channel…
        </p>
      )}

      {status === 'error' && (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <Info className="mt-0.5 h-4 w-4 flex-shrink-0" />
          {message}
        </p>
      )}

      {status === 'prerelease' && (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          The newest release is a pre-release, so you are already on the latest stable version.
        </p>
      )}

      {status === 'up-to-date' && (
        <div className="rounded-2xl border border-border bg-muted/30 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-primary">
            <CheckCircle2 className="h-4 w-4" /> You are up to date
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {release?.version ? `The latest release is v${release.version}` : 'There is no newer release'}
            {publishedAt ? `, published ${publishedAt}` : ''}.
          </p>
        </div>
      )}

      {(status === 'available' || status === 'unknown') && release && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {status === 'available' ? 'Update available' : 'Latest release'}
          </p>
          <p className="mt-1 text-lg font-bold text-foreground">{release.name || `v${release.version}`}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {release.version ? `Version ${release.version}` : 'Version unknown'}
            {publishedAt ? ` · ${publishedAt}` : ''}
            {size ? ` · ${size}` : ''}
          </p>

          {status === 'unknown' && (
            <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
              <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
              This build does not embed a version, so the newest release is shown for reference.
            </p>
          )}

          {release.notes && (
            <p className="mt-3 whitespace-pre-line rounded-xl border border-border bg-muted/40 p-3 text-sm leading-6 text-muted-foreground">
              {release.notes}
            </p>
          )}

          {checksum && (
            <div className="mt-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">SHA-256</p>
              <code className="mt-1 block break-all rounded-lg border border-border bg-background px-2 py-1.5 text-[11px] leading-5 text-foreground">
                {checksum}
              </code>
            </div>
          )}

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            {downloadUrl && (
              <a
                href={downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
              >
                <Download className="h-4 w-4" />
                {release.apkUrl ? 'Download update' : 'Open release'}
              </a>
            )}
            {release.htmlUrl && (
              <a
                href={release.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-muted"
              >
                <ExternalLink className="h-4 w-4" />
                Release notes
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
