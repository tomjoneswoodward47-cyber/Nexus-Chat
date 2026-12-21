import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react'
import { DEFAULT_REPO } from '../lib/appUpdate'
import { listDownloadChannels } from '../lib/downloadMirrors'

// The three ways a visitor can obtain the signed APK. The streamed route is the
// default because it is the only one that can show live progress and verify the
// file against its published SHA-256 before it is installed.
const SOURCES = [
  {
    id: 'stream',
    label: 'Direct fast stream',
    hint: 'Recommended — live progress and SHA-256 verification.',
  },
  {
    id: 'github',
    label: 'GitHub Releases',
    hint: 'Direct fallback straight from the release page.',
  },
  {
    id: 'oss',
    label: 'Obtainium / F-Droid / mirrors',
    hint: 'Open-source catalogues and independent mirrors.',
  },
]

// The steps a phone shows after the package is saved. The last step covers the
// certified-device path Google’s 2027 rules introduce for unregistered sideloads.
const INSTALL_STEPS = [
  'Tap Install APK — or open the saved file from your browser’s Downloads list.',
  'If Android asks, allow your browser to “Install unknown apps” in Settings.',
  'Certified Android devices show a one-time “Allow apps from unverified developers” prompt; the first-time approval can take up to 24 hours.',
]

function formatBytes(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const scaled = n / 1024 ** index
  return `${scaled.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function formatSpeed(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '—'
  return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—'
  if (seconds < 1) return '<1s'
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

async function sha256Hex(buffer) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

// A self-contained download machine: it loads the release metadata, streams the
// signed APK through /api/apk/stream while reporting live progress, verifies the
// result against the published SHA-256, and only then offers the install link.
// Every failure degrades to a one-click direct GitHub download.
export default function ApkDownloadMachine({ className = '' }) {
  const [machine, setMachine] = useState('loading-meta') // loading-meta | idle | downloading | verifying | ready | error | cancelled
  const [meta, setMeta] = useState(null)
  const [metaError, setMetaError] = useState('')
  const [source, setSource] = useState('stream')
  const [sourceOpen, setSourceOpen] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [progress, setProgress] = useState(null)
  const [verify, setVerify] = useState('idle') // idle | match | mismatch | unavailable
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [artifact, setArtifact] = useState(null) // { url, name, size }

  const abortRef = useRef(null)
  const blobUrlRef = useRef('')
  const sourceMenuRef = useRef(null)

  const loadMeta = useCallback(async () => {
    setMachine('loading-meta')
    setMetaError('')
    setError('')
    try {
      const response = await fetch('/api/apk/latest', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data || data.ok === false) {
        if (data && data.releasesUrl) setMeta({ releasesUrl: data.releasesUrl })
        setMetaError((data && data.message) || 'The release information is unavailable right now.')
        setMachine('error')
        return
      }
      setMeta(data)
      setMachine('idle')
    } catch {
      setMetaError('You appear to be offline. The release information could not be loaded.')
      setMachine('error')
    }
  }, [])

  useEffect(() => {
    loadMeta()
  }, [loadMeta])

  // Revoke the previously-generated object URL on reset, re-download or unmount
  // so a long session never leaks Blob memory.
  const revokeArtifact = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current)
      blobUrlRef.current = ''
    }
  }, [])

  // Abort any in-flight stream and release the Blob URL when the page unmounts.
  useEffect(
    () => () => {
      if (abortRef.current) abortRef.current.abort()
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current)
    },
    [],
  )

  useEffect(() => {
    if (!sourceOpen) return undefined
    const onPointerDown = (event) => {
      if (sourceMenuRef.current && !sourceMenuRef.current.contains(event.target)) setSourceOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setSourceOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [sourceOpen])

  const releasesUrl = meta?.releasesUrl || `https://github.com/${DEFAULT_REPO}/releases/latest`
  const streamUrl = meta?.streamUrl || ''
  const expectedSha = meta?.sha256 || ''
  const apkUrl = meta?.apk?.url || ''
  const version = meta?.version || ''
  const canStream = Boolean(streamUrl && meta?.apk?.url)

  const mirrorChannels = useMemo(
    () => listDownloadChannels({ platform: 'android' }).filter((channel) => channel.id !== 'website'),
    [],
  )

  const startStream = useCallback(async () => {
    if (!meta?.streamUrl) return
    if (abortRef.current) abortRef.current.abort()
    const controller = new AbortController()
    abortRef.current = controller

    revokeArtifact()
    setSource('stream')
    setMachine('downloading')
    setVerify('idle')
    setError('')
    setArtifact(null)
    let total = Number(meta.apk?.size) || 0
    setProgress({ received: 0, total, percent: 0, speed: 0, eta: null })

    const chunks = []
    let received = 0
    let lastTime = performance.now()
    let lastBytes = 0
    let smoothed = 0
    let lastPaint = 0

    try {
      const response = await fetch(meta.streamUrl, {
        signal: controller.signal,
        headers: { Accept: 'application/vnd.android.package-archive' },
      })
      if (!response.ok || !response.body) throw new Error(`stream failed (HTTP ${response.status})`)

      const headerLength = Number(response.headers.get('Content-Length'))
      if (Number.isFinite(headerLength) && headerLength > 0) total = headerLength

      const reader = response.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        received += value.length
        const now = performance.now()
        const elapsed = (now - lastTime) / 1000
        if (elapsed >= 0.25) {
          const instant = (received - lastBytes) / elapsed
          smoothed = smoothed ? smoothed * 0.7 + instant * 0.3 : instant
          lastTime = now
          lastBytes = received
          if (now - lastPaint > 120) {
            lastPaint = now
            const eta = smoothed > 0 && total > received ? (total - received) / smoothed : null
            setProgress({ received, total, percent: total ? Math.min(100, (received / total) * 100) : 0, speed: smoothed, eta })
          }
        }
      }
      // A `Content-Length: 0` header or an empty chunked body would otherwise be
      // saved as a zero-byte file that cannot install; treat it as a failure.
      if (received === 0) throw new Error('empty stream')
      setProgress({ received, total: total || received, percent: 100, speed: smoothed, eta: 0 })

      const file = new Blob(chunks, { type: 'application/vnd.android.package-archive' })
      const name = meta.apk?.name || `nexus-chat-${version || 'release'}.apk`

      let nextVerify = 'unavailable'
      if (expectedSha && globalThis.crypto?.subtle) {
        setMachine('verifying')
        const digest = await sha256Hex(await file.arrayBuffer())
        nextVerify = digest === expectedSha.toLowerCase() ? 'match' : 'mismatch'
      }

      revokeArtifact()
      const url = URL.createObjectURL(file)
      blobUrlRef.current = url
      setArtifact({ url, name, size: file.size })
      setVerify(nextVerify)
      setMachine('ready')
    } catch (streamError) {
      if (controller.signal.aborted) {
        setMachine('cancelled')
        setProgress(null)
        return
      }
      setError('The fast stream failed. Use the direct GitHub download below, or retry.')
      setMachine('error')
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }, [meta, version, expectedSha, revokeArtifact])

  const cancel = useCallback(() => {
    if (abortRef.current) abortRef.current.abort()
    abortRef.current = null
    revokeArtifact()
  }, [revokeArtifact])

  const copyChecksum = async () => {
    if (!expectedSha) return
    try {
      await navigator.clipboard.writeText(expectedSha)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard access can be denied; the hash stays selectable.
    }
  }

  const activeSource = SOURCES.find((item) => item.id === source) || SOURCES[0]
  const busy = machine === 'downloading' || machine === 'verifying'

  // The distribution-source picker, shared by the live-release view and the
  // "no release published yet" fallback, so a visitor is never left without a
  // way to reach the GitHub Release or the mirror catalogues.
  const sourceDropdown = (
    <div ref={sourceMenuRef} className="relative mt-5">
      <button
        type="button"
        onClick={() => setSourceOpen((value) => !value)}
        aria-expanded={sourceOpen}
        aria-haspopup="listbox"
        className="inline-flex w-full items-center justify-between gap-2 rounded-full border border-border bg-muted px-5 py-3 text-left font-semibold text-foreground transition hover:bg-muted/80"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Download className="h-5 w-5 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate">{activeSource.label}</span>
            <span className="block truncate text-xs font-normal text-muted-foreground">{activeSource.hint}</span>
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition ${sourceOpen ? 'rotate-180' : ''}`} />
      </button>

      {sourceOpen && (
        <ul
          role="listbox"
          className="absolute z-30 mt-2 w-full overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
        >
          {SOURCES.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                role="option"
                aria-selected={source === item.id}
                onClick={() => {
                  setSource(item.id)
                  setSourceOpen(false)
                }}
                className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-muted/60"
              >
                <Check className={`mt-0.5 h-4 w-4 shrink-0 ${source === item.id ? 'text-primary' : 'opacity-0'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-foreground">{item.label}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{item.hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  // The open-source catalogue list, or a "coming soon" note when no mirror is
  // configured yet. Rendered in both the live and the no-release views.
  const mirrorList =
    mirrorChannels.length > 0 ? (
      <ul className="space-y-2">
        {mirrorChannels.map((channel) => (
          <li key={channel.id}>
            <a
              href={channel.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3 transition hover:bg-muted/60"
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  {channel.label}
                  <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{channel.description}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    ) : (
      <div className="rounded-xl border border-dashed border-border bg-muted/20 p-4">
        <p className="text-sm font-medium text-foreground">Open-source catalogues — coming soon</p>
        <p className="mt-1 text-xs leading-6 text-muted-foreground">
          Nexus Chat is free and open source. Obtainium, F-Droid and independent mirrors will appear here once each
          listing is live. Until then, use one of the two sources above.
        </p>
      </div>
    )

  if (machine === 'loading-meta') {
    return (
      <section aria-labelledby="apk-machine-heading" className={`rounded-2xl border border-border bg-card p-6 shadow-sm ${className}`}>
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
            <Download className="h-5 w-5 text-primary" />
          </span>
          <div>
            <h2 id="apk-machine-heading" className="text-lg font-semibold">
              Download Nexus Chat for Android
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">Loading the latest signed release…</p>
          </div>
        </div>
        <div className="mt-5 h-28 animate-pulse rounded-xl border border-border bg-muted/30" />
      </section>
    )
  }

  if (!meta || !meta.apk || !meta.apk.url) {
    return (
      <section aria-labelledby="apk-machine-heading" className={`rounded-2xl border border-border bg-card p-6 shadow-sm ${className}`}>
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <Download className="h-5 w-5 text-primary" />
          </span>
          <div>
            <h2 id="apk-machine-heading" className="text-lg font-semibold">
              Download Nexus Chat for Android
            </h2>
            <p role="alert" className="mt-1 flex items-start gap-2 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{metaError || 'The signed package is not published yet.'}</span>
            </p>
          </div>
        </div>

        {/* The picker stays available with no release published, so the visitor
            can still reach the GitHub Releases page or a mirror instead of a
            dead-end spinner. */}
        {sourceDropdown}

        {source === 'oss' && <div className="mt-5">{mirrorList}</div>}

        <div className="mt-5 flex flex-wrap gap-3">
          <a
            href={releasesUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-3 font-semibold text-primary-foreground transition hover:bg-primary/90"
          >
            <Download className="h-5 w-5" /> Open GitHub Releases
          </a>
          <button
            type="button"
            onClick={loadMeta}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-border bg-muted px-5 py-3 font-semibold text-foreground transition hover:bg-muted/80"
          >
            <RotateCw className="h-4 w-4" /> Retry
          </button>
        </div>
      </section>
    )
  }

  return (
    <section aria-labelledby="apk-machine-heading" className={`rounded-2xl border border-border bg-card p-6 shadow-sm ${className}`}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Download className="h-5 w-5 text-primary" />
        </span>
        <div>
          <h2 id="apk-machine-heading" className="text-lg font-semibold">
            Download Nexus Chat for Android
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Pick a source, watch the download, and verify the file against its published SHA-256 before installing.
          </p>
        </div>
      </div>

      {/* Live release card */}
      <div className="mt-5 rounded-xl border border-border bg-muted/30 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-foreground">
            Nexus Chat{version ? ` · v${version}` : ''}
          </p>
          <span className="rounded-full border border-border bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
            {formatBytes(meta.apk.size)}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {meta.publishedAt ? `Published ${formatDate(meta.publishedAt)}` : 'Latest signed release'}
          {meta.apk.name ? ` · ${meta.apk.name}` : ''}
        </p>

        {meta.notes && (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => setNotesOpen((value) => !value)}
              aria-expanded={notesOpen}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
            >
              Release notes
              <ChevronDown className={`h-3.5 w-3.5 transition ${notesOpen ? 'rotate-180' : ''}`} />
            </button>
            {notesOpen && (
              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-3 text-xs leading-5 text-muted-foreground">
                {meta.notes}
              </pre>
            )}
          </div>
        )}

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-background px-2 py-1.5 text-[11px] leading-5 text-foreground">
            {expectedSha || 'No checksum published for this release.'}
          </code>
          <button
            type="button"
            onClick={copyChecksum}
            disabled={!expectedSha}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-muted/80 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
            {copied ? 'SHA-256 copied' : 'Copy SHA-256'}
          </button>
        </div>
      </div>

      {/* Distribution source dropdown */}
      {sourceDropdown}

      {/* Source panels */}
      {source === 'stream' && (
        <div className="mt-5">
          {machine === 'idle' && (
            <button
              type="button"
              onClick={startStream}
              disabled={!canStream}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-5 py-3.5 font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
            >
              <Download className="h-5 w-5" /> Download APK
            </button>
          )}

          {machine === 'downloading' && progress && (
            <div aria-live="polite">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-200"
                  style={{ width: `${Math.max(2, progress.percent || 0)}%` }}
                />
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Progress</p>
                  <p className="text-sm font-semibold text-foreground">{(progress.percent || 0).toFixed(0)}%</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Speed</p>
                  <p className="text-sm font-semibold text-foreground">{formatSpeed(progress.speed)}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Remaining</p>
                  <p className="text-sm font-semibold text-foreground">{formatEta(progress.eta)}</p>
                </div>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {formatBytes(progress.received)} of {formatBytes(progress.total)}
              </p>
              <button
                type="button"
                onClick={cancel}
                className="mt-3 inline-flex items-center justify-center gap-2 rounded-full border border-border bg-muted px-5 py-2.5 text-sm font-semibold text-foreground transition hover:bg-muted/80"
              >
                <X className="h-4 w-4" /> Cancel download
              </button>
            </div>
          )}

          {machine === 'verifying' && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" /> Verifying the SHA-256 checksum…
            </p>
          )}

          {machine === 'ready' && artifact && (
            <div aria-live="polite">
              <div className="flex flex-wrap items-center gap-2">
                {verify === 'match' && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-sm font-semibold text-primary">
                    <ShieldCheck className="h-4 w-4" /> Verified
                  </span>
                )}
                {verify === 'mismatch' && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-destructive/40 bg-destructive/10 px-3 py-1 text-sm font-semibold text-destructive">
                    <ShieldAlert className="h-4 w-4" /> Checksum mismatch
                  </span>
                )}
                {verify === 'unavailable' && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-3 py-1 text-sm font-semibold text-muted-foreground">
                    <ShieldAlert className="h-4 w-4" /> Not verified
                  </span>
                )}
                <span className="text-xs text-muted-foreground">{formatBytes(artifact.size)} · {artifact.name}</span>
              </div>

              {verify === 'mismatch' ? (
                <div className="mt-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
                  <p className="flex items-start gap-2 text-sm text-destructive">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      The downloaded file does not match the published SHA-256. Installation is blocked. Retry the
                      download, or use the direct GitHub download below.
                    </span>
                  </p>
                </div>
              ) : verify === 'unavailable' ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  No SHA-256 was published for this release, so the file could not be verified. Install only if you trust
                  the source.
                </p>
              ) : null}

              <div className="mt-4 flex flex-wrap gap-3">
                <a
                  href={verify === 'mismatch' ? undefined : artifact.url}
                  download={artifact.name}
                  aria-disabled={verify === 'mismatch'}
                  className={`inline-flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-3 font-semibold text-primary-foreground transition hover:bg-primary/90 ${
                    verify === 'mismatch' ? 'pointer-events-none cursor-not-allowed opacity-50' : ''
                  }`}
                >
                  <Download className="h-5 w-5" /> Install APK
                </a>
                <button
                  type="button"
                  onClick={startStream}
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-border bg-muted px-5 py-3 font-semibold text-foreground transition hover:bg-muted/80"
                >
                  <RotateCw className="h-4 w-4" /> Download again
                </button>
              </div>

              <div className="mt-5 rounded-xl border border-border bg-muted/30 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Smartphone className="h-4 w-4 text-primary" /> Install on Android
                </p>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-6 text-muted-foreground">
                  {INSTALL_STEPS.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>
          )}

          {machine === 'cancelled' && (
            <div aria-live="polite" className="rounded-xl border border-border bg-muted/30 p-4">
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <X className="h-4 w-4" /> Download cancelled — nothing was saved.
              </p>
              <button
                type="button"
                onClick={() => {
                  revokeArtifact()
                  setArtifact(null)
                  setVerify('idle')
                  setError('')
                  setProgress(null)
                  setMachine('idle')
                }}
                className="mt-3 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
              >
                Start again
              </button>
            </div>
          )}

          {machine === 'error' && (
            <div aria-live="polite" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4">
              <p className="flex items-start gap-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error || 'The download failed.'}</span>
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={startStream}
                  disabled={!canStream}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <RotateCw className="h-4 w-4" /> Retry stream
                </button>
                <a
                  href={apkUrl || releasesUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-border bg-muted px-5 py-2.5 text-sm font-semibold text-foreground transition hover:bg-muted/80"
                >
                  <Download className="h-4 w-4" /> Direct GitHub download
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {source === 'github' && (
        <div className="mt-5">
          <a
            href={apkUrl || releasesUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-5 py-3.5 font-semibold text-primary-foreground transition hover:bg-primary/90 sm:w-auto"
          >
            <Download className="h-5 w-5" /> Download from GitHub Releases
          </a>
          <p className="mt-2 text-xs text-muted-foreground">
            Bypasses the streaming proxy — your browser downloads the asset directly from GitHub. No progress bar or
            automatic verification on this path.
          </p>
        </div>
      )}

      {source === 'oss' && <div className="mt-5">{mirrorList}</div>}

      {/* Zero-break fallback, always available */}
      {source !== 'stream' && (
        <button
          type="button"
          onClick={() => {
            setSource('stream')
            startStream()
          }}
          disabled={!canStream || busy}
          className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCw className="h-3.5 w-3.5" /> Prefer the verified fast stream with progress
        </button>
      )}
    </section>
  )
}
