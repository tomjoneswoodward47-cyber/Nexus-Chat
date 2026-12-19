import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Copy, Download, ExternalLink } from 'lucide-react'
import { listDownloadChannels } from '../lib/downloadMirrors'
import { fetchChecksum, fetchLatestRelease } from '../lib/appUpdate'

// A reusable download-source dropdown. It is shared by the public /download page
// and the in-app "Download & mirrors" screen so both surfaces list exactly the
// channels that resolve to a real target (an unconfigured mirror is omitted
// upstream). It also offers the latest release's SHA-256 for verification and
// resolves to nothing at all when a platform has no published channel.
export default function DownloadDropdown({
  platform = 'android',
  label = 'More download options',
  align = 'left',
  className = '',
}) {
  const channels = useMemo(() => listDownloadChannels({ platform }), [platform])
  const [open, setOpen] = useState(false)
  const [checksum, setChecksum] = useState('')
  const [copied, setCopied] = useState(false)
  const containerRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // The checksum is fetched only when the menu is first opened, and only once.
  useEffect(() => {
    if (!open || checksum) return undefined
    let active = true
    fetchLatestRelease().then((result) => {
      if (!active || !result.ok) return undefined
      return fetchChecksum({ release: result.release }).then((value) => {
        if (active) setChecksum(value || '')
      })
    })
    return () => {
      active = false
    }
  }, [open, checksum])

  if (channels.length === 0) return null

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
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-border bg-muted px-5 py-3 font-semibold text-foreground transition hover:bg-muted/80"
      >
        <Download className="h-5 w-5" />
        {label}
        <ChevronDown className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className={`absolute z-30 mt-2 w-full min-w-[16rem] overflow-hidden rounded-2xl border border-border bg-card shadow-xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <ul className="max-h-80 overflow-y-auto" aria-label="Download options">
            {channels.map((channel) => (
              <li key={channel.id}>
                <a
                  href={channel.url}
                  target={channel.scheme ? undefined : '_blank'}
                  rel={channel.scheme ? undefined : 'noopener noreferrer'}
                  onClick={() => setOpen(false)}
                  className="flex items-start gap-3 px-4 py-3 transition hover:bg-muted/60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                      {channel.label}
                      {!channel.scheme && <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{channel.description}</p>
                  </div>
                </a>
              </li>
            ))}
          </ul>

          <div className="border-t border-border p-3">
            <button
              type="button"
              onClick={copyChecksum}
              disabled={!checksum}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-border bg-muted px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-muted/80 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
              {copied ? 'SHA-256 copied' : 'Copy SHA-256'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
