import { useEffect, useState } from 'react'
import { Check, Copy, ShieldCheck } from 'lucide-react'
import DownloadDropdown from './DownloadDropdown'
import { SIDELOAD_STEPS } from '../lib/downloadMirrors'
import { fetchChecksum, fetchLatestRelease } from '../lib/appUpdate'

// Store-independent download help. Nexus Chat ships as a signed APK attached to
// a GitHub Release (and any configured mirror), so there is no store listing and
// no device registration: pick a source, verify the file with its published
// SHA-256, and follow the sideloading steps.
export default function DownloadVerifyCard({ platform = 'android', className = '' }) {
  const [checksum, setChecksum] = useState('')
  const [version, setVersion] = useState('')
  const [status, setStatus] = useState('loading') // loading | ready | unavailable
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let active = true
    setStatus('loading')
    fetchLatestRelease()
      .then(async (result) => {
        if (!active) return
        if (!result.ok) {
          setStatus('unavailable')
          return
        }
        setVersion(result.release.version || result.release.tag || '')
        const value = await fetchChecksum({ release: result.release })
        if (!active) return
        setChecksum(value || '')
        setStatus('ready')
      })
      .catch(() => {
        if (active) setStatus('unavailable')
      })
    return () => {
      active = false
    }
  }, [])

  const copyChecksum = async () => {
    if (!checksum) return
    try {
      await navigator.clipboard.writeText(checksum)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard access can be denied; the user can still select the hash.
    }
  }

  return (
    <section
      aria-labelledby="download-verify-heading"
      className={`rounded-2xl border border-border bg-card p-6 shadow-sm ${className}`}
    >
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <ShieldCheck className="h-5 w-5 text-primary" />
        </span>
        <div>
          <h2 id="download-verify-heading" className="text-lg font-semibold">
            Download &amp; verify
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Nexus Chat is free to install and free to use. Pick a download source, then verify the
            file with its SHA-256 before installing.
          </p>
        </div>
      </div>

      <div className="mt-5 sm:max-w-xs">
        <DownloadDropdown platform={platform} label="Choose a download source" className="w-full" />
      </div>

      <div className="mt-5 rounded-xl border border-border bg-muted/30 p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Latest release SHA-256
          {version ? ` · v${version}` : ''}
        </p>
        {status === 'loading' && (
          <p className="mt-1 text-sm text-muted-foreground">Loading the release checksum…</p>
        )}
        {status === 'unavailable' && (
          <p className="mt-1 text-sm text-muted-foreground">
            The release checksum is unavailable right now. Open the source above and read the
            checksum shown with the release.
          </p>
        )}
        {status === 'ready' && (
          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-background px-2 py-1.5 text-[11px] leading-5 text-foreground">
              {checksum || 'No checksum published for this release.'}
            </code>
            <button
              type="button"
              onClick={copyChecksum}
              disabled={!checksum}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-muted/80 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
              {copied ? 'SHA-256 copied' : 'Copy SHA-256'}
            </button>
          </div>
        )}
      </div>

      <div className="mt-5 rounded-xl border border-border bg-muted/30 p-4">
        <p className="text-sm font-semibold text-foreground">Installing on Android</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-6 text-muted-foreground">
          {SIDELOAD_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
    </section>
  )
}
