import { useEffect, useState } from 'react'
import { Check, Copy, Download, Sparkles, X } from 'lucide-react'
import { useAppUpdate } from '../hooks/useAppUpdate'
import { fetchChecksum } from '../lib/appUpdate'

// A non-intrusive "update available" sheet for the Android release channel. It
// only appears inside the native shell when a newer release exists — the hook
// stays silent for every failure (offline, timeout, rate limit), so an
// unreachable update service never blocks the app. The download is served from
// the in-app `/api/apk/stream` proxy, so no repository, owner or external URL is
// ever revealed and nothing opens outside the app.
export default function AppUpdatePrompt() {
  const { status, release, skip, dismiss } = useAppUpdate()
  const [checksum, setChecksum] = useState('')
  const [copied, setCopied] = useState(false)

  const visible = status === 'available' && Boolean(release)

  // The published `.apk.sha256` sidecar is fetched lazily so the dialog can show
  // (and let the user copy) the hash before installing.
  useEffect(() => {
    if (!visible) {
      setChecksum('')
      setCopied(false)
      return undefined
    }
    let active = true
    fetchChecksum({ release }).then((value) => {
      if (active) setChecksum(value || '')
    })
    return () => {
      active = false
    }
  }, [visible, release])

  useEffect(() => {
    if (!visible) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') dismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visible, dismiss])

  if (!visible) return null

  const streamUrl = release.streamUrl || ''

  const copyChecksum = async () => {
    if (!checksum) return
    try {
      await navigator.clipboard.writeText(checksum)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard access can be denied; the hash stays on screen for manual copy.
    }
  }

  // Download through the same-origin proxy so the install stays inside the app
  // and the release host is never surfaced to the user.
  const openDownload = () => {
    if (!streamUrl) return
    const anchor = document.createElement('a')
    anchor.href = streamUrl
    anchor.download = release.apkName || ''
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    dismiss()
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-3 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-update-title"
    >
      <div className="absolute inset-0" onClick={dismiss} />
      <div className="relative z-10 flex max-h-[calc(100dvh_-_2rem)] w-full max-w-md flex-col overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <h3 id="app-update-title" className="text-lg font-semibold text-foreground">
              Update available
            </h3>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Close"
            className="text-muted-foreground transition hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-2 text-sm text-muted-foreground">
          Nexus Chat <span className="font-medium text-foreground">{release.version}</span> is ready to install.
        </p>

        {release.notes && (
          <p className="mt-3 whitespace-pre-line rounded-xl border border-border bg-muted/40 p-3 text-sm leading-6 text-muted-foreground">
            {release.notes}
          </p>
        )}

        {checksum && (
          <div className="mt-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">SHA-256</p>
            <div className="mt-1 flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-background px-2 py-1.5 text-[11px] leading-5 text-foreground">
                {checksum}
              </code>
              <button
                type="button"
                onClick={copyChecksum}
                aria-label="Copy SHA-256"
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground transition hover:bg-muted/80"
              >
                {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={skip}
            className="rounded-full border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-muted/80"
          >
            Skip this version
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="rounded-full border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-muted/80"
          >
            Later
          </button>
          <button
            type="button"
            onClick={openDownload}
            disabled={!streamUrl}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            Download update
          </button>
        </div>
      </div>
    </div>
  )
}
