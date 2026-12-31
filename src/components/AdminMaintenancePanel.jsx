import { useState } from 'react'
import { CheckCircle2, LoaderCircle, Play, RefreshCw, Rocket, XCircle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isAppwriteAuthEnabled } from '../lib/appwrite'

async function adminAuthHeader() {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

function SummaryRow({ label, value }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-border py-1.5 text-sm first:border-t-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium text-foreground">{value}</span>
    </div>
  )
}

function ReportSummary({ report }) {
  const validation = report.validation
  const verification = report.verification
  const disabledChecks = (validation?.checks || []).filter((check) => !check.ok)
  return (
    <div className="mt-4 rounded-2xl border border-border bg-muted p-4">
      <SummaryRow label="Transaction" value={report.committed ? 'Committed atomically' : 'Rolled back'} />
      <SummaryRow label="Validation" value={validation?.ok ? 'Passed' : `Failed${disabledChecks.length ? ` (${disabledChecks.map((c) => c.name).join(', ')})` : ''}`} />
      <SummaryRow label="Policies dropped" value={report.dropped?.length ?? 0} />
      <SummaryRow label="Policies recreated" value={`${report.created?.length ?? 0} / ${report.expectedPolicyCount}`} />
      <SummaryRow label="Verification" value={verification?.ok ? 'All policies present and correct' : 'Mismatch detected'} />
      <SummaryRow label="Audit log" value={report.auditLogged ? 'Recorded' : 'Not recorded'} />
      <SummaryRow label="Duration" value={report.startedAt && report.finishedAt ? `${Math.max(0, new Date(report.finishedAt) - new Date(report.startedAt))} ms` : '—'} />
    </div>
  )
}

export default function AdminMaintenancePanel() {
  const [status, setStatus] = useState('idle')
  const [message, setMessage] = useState('')
  const [report, setReport] = useState(null)
  const appwrite = isAppwriteAuthEnabled()
  const busy = status === 'running'

  const runScript = async () => {
    setStatus('running')
    setMessage('')
    setReport(null)
    try {
      const response = await fetch('/api/admin/maintenance', {
        method: 'POST',
        headers: { ...(await adminAuthHeader()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refresh-rls-policies' }),
      })
      const body = await response.json().catch(() => null)
      setReport(body?.report || null)
      if (!response.ok || !body?.ok) {
        setStatus('error')
        setMessage(body?.error || `The maintenance script failed (HTTP ${response.status}).`)
        return
      }
      setStatus('success')
      setMessage('All Row Level Security policies were refreshed inside a single transaction.')
    } catch {
      setStatus('error')
      setMessage('The maintenance script could not reach the server. This is expected in a local preview.')
    }
  }

  return (
    <>
      <section className="nx-card mt-8 rounded-[24px] border border-border bg-card p-6 shadow-sm">
        <h2 className="text-xl font-semibold">Database maintenance</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Runs the RLS policy refresh script. It validates the expected schemas, then drops and recreates every Row Level
          Security policy inside one atomic transaction: either the whole refresh commits, or nothing changes. Concurrent
          sessions keep seeing the complete policy set and never a missing or half-applied policy.
        </p>
        <button
          type="button"
          onClick={runScript}
          disabled={busy || appwrite}
          className="mt-4 inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-primary hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          Run Script
        </button>
        {appwrite && (
          <p className="mt-3 text-sm text-muted-foreground">
            This script runs against the Supabase project and is unavailable while the Appwrite identity provider is enabled.
          </p>
        )}
        {message && (
          <p className={`mt-4 flex items-start gap-2 text-sm ${status === 'success' ? 'text-primary' : 'text-destructive'}`}>
            {status === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            {message}
          </p>
        )}
        {report && <ReportSummary report={report} />}
        {status === 'error' && (
          <button
            type="button"
            onClick={runScript}
            disabled={busy}
            className="mt-3 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" /> Try again
          </button>
        )}
      </section>
      <AppReleaseScript />
    </>
  )
}

// A second run-script for the release channel: it checks the latest published
// app Release against the newest version in the repository and republishes it
// when the two have drifted apart.
function AppReleaseScript() {
  const [status, setStatus] = useState('idle')
  const [message, setMessage] = useState('')
  const [report, setReport] = useState(null)
  const busy = status === 'running'

  const checkRelease = async () => {
    setStatus('running')
    setMessage('')
    setReport(null)
    try {
      const response = await fetch('/api/admin/maintenance', {
        method: 'POST',
        headers: { ...(await adminAuthHeader()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'release-status' }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.ok) {
        setStatus('error')
        setMessage(body?.error || `The release check failed (HTTP ${response.status}).`)
        return
      }
      const result = body.report || {}
      setReport(result)
      setStatus('success')
      setMessage(
        result.dispatched
          ? `The published release was behind ${result.newest?.tag || result.ref}. The release workflow was dispatched for ${result.ref}.`
          : 'The latest published release already matches the newest version in the repository.',
      )
    } catch {
      setStatus('error')
      setMessage('The release check could not reach the server. This is expected in a local preview.')
    }
  }

  return (
    <section className="nx-card mt-8 rounded-[24px] border border-border bg-card p-6 shadow-sm">
      <h2 className="text-xl font-semibold">App release</h2>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Checks the newest version in the repository against the latest published GitHub Release. When a tag has no
        matching Release — because the release workflow was skipped or failed — it re-runs the release workflow for
        that tag so the download channel catches up, and does nothing when the two already match.
      </p>
      <button
        type="button"
        onClick={checkRelease}
        disabled={busy}
        className="mt-4 inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-primary hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
        Check &amp; update release
      </button>
      {message && (
        <p className={`mt-4 flex items-start gap-2 text-sm ${status === 'success' ? 'text-primary' : 'text-destructive'}`}>
          {status === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
          {message}
        </p>
      )}
      {report && (
        <div className="mt-4 rounded-2xl border border-border bg-muted p-4">
          <SummaryRow label="Published release" value={report.published?.version ? `v${report.published.version}` : 'None yet'} />
          <SummaryRow label="Newest version in repo" value={report.newest?.version ? `v${report.newest.version}` : 'Unknown'} />
          <SummaryRow label="Running app version" value={report.runningVersion || 'Not embedded'} />
          <SummaryRow label="Release workflow" value={report.workflow || '—'} />
          <SummaryRow label="Release workflow run" value={report.dispatched ? `Dispatched for ${report.ref}` : 'Not needed'} />
        </div>
      )}
      {status === 'error' && (
        <button
          type="button"
          onClick={checkRelease}
          disabled={busy}
          className="mt-3 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" /> Try again
        </button>
      )}
    </section>
  )
}

// A third run-script: it builds the next version of the app end to end. The
// dispatched release workflow runs the production web build, syncs the
// Capacitor Android project (copying dist into
// android/app/src/main/assets/public) and builds the signed APK with the new
// version stamped into both the website and the APK, then publishes the GitHub
// Release so the version page and the in-app updater pick it up.
//
// Exported so the maintenance page can pin it to the top: building the next
// release is the operation an operator opens this page for, so it is surfaced
// first rather than buried under the lower-frequency checks.
export function BuildAppScript() {
  const [status, setStatus] = useState('idle')
  const [message, setMessage] = useState('')
  const [report, setReport] = useState(null)
  const [version, setVersion] = useState('')
  const busy = status === 'running'

  const buildApp = async () => {
    setStatus('running')
    setMessage('')
    setReport(null)
    try {
      const response = await fetch('/api/admin/maintenance', {
        method: 'POST',
        headers: { ...(await adminAuthHeader()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'build-app', version: version.trim() }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.ok) {
        setStatus('error')
        setMessage(body?.error || `The app build could not be started (HTTP ${response.status}).`)
        return
      }
      const result = body.report || {}
      setReport(result)
      setStatus('success')
      setMessage(
        `Building v${result.version} in GitHub Actions. The web bundle, the Capacitor sync and the signed APK are produced together, and the Release is published as Nexus Chat v${result.version}.`,
      )
    } catch {
      setStatus('error')
      setMessage('The app build could not reach the server. This is expected in a local preview.')
    }
  }

  return (
    <section className="nx-card rounded-[24px] border border-primary/30 bg-card p-6 shadow-sm ring-1 ring-primary/10">
      <p className="text-xs font-semibold uppercase tracking-[0.28em] text-primary">Release</p>
      <h2 className="mt-2 text-xl font-semibold">Build app</h2>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Builds the next version of the app: the production web build, the Capacitor Android sync
        (which copies <span className="font-mono text-xs">dist</span> into{' '}
        <span className="font-mono text-xs">android/app/src/main/assets/public</span>) and the signed
        APK, with the new version stamped into both the website and the APK. Leave the version blank to
        advance the patch number automatically, or enter one explicitly.
      </p>
      <input
        value={version}
        onChange={(event) => setVersion(event.target.value)}
        placeholder="Next version, e.g. 1.2.1 (blank advances automatically)"
        inputMode="numeric"
        className="mt-4 w-full max-w-xs rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
      />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={buildApp}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          Build app
        </button>
      </div>
      {message && (
        <p className={`mt-4 flex items-start gap-2 text-sm ${status === 'success' ? 'text-primary' : 'text-destructive'}`}>
          {status === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
          {message}
        </p>
      )}
      {report && (
        <div className="mt-4 rounded-2xl border border-border bg-muted p-4">
          <SummaryRow label="Version being built" value={report.version ? `v${report.version}` : '—'} />
          <SummaryRow
            label="Previous newest version"
            value={report.newest?.version ? `v${report.newest.version}` : (report.published?.version ? `v${report.published.version}` : 'None yet')}
          />
          <SummaryRow label="Release workflow" value={report.workflow || '—'} />
          <SummaryRow label="Workflow ref" value={report.ref || '—'} />
        </div>
      )}
      {status === 'error' && (
        <button
          type="button"
          onClick={buildApp}
          disabled={busy}
          className="mt-3 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" /> Try again
        </button>
      )}
    </section>
  )
}
