import { useCallback, useEffect, useMemo, useState } from 'react'
import { Database, LoaderCircle, RefreshCw, ShieldCheck, Upload } from 'lucide-react'
import { callAdminApi } from '../../lib/adminApi'
import { AdminActionButton, AdminCard, AdminNotice, AdminPill } from './AdminUI'

const STATUS_LABELS = {
  configured: ['Configured', 'success'],
  managed: ['Supabase-managed', 'success'],
  missing: ['Not set', 'warning'],
  shared: ['Shared target', 'warning'],
  conflict: ['Duplicate entries', 'danger'],
  unavailable: ['Unavailable', 'danger'],
  unsupported: ['Reserved by Supabase', 'neutral'],
  'not-applicable': ['Not used', 'neutral'],
}

function VariableStatus({ state }) {
  const [label, tone] = STATUS_LABELS[state] || STATUS_LABELS.unavailable
  return <AdminPill tone={tone}>{label}</AdminPill>
}

function StatusItem({ label, state }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <VariableStatus state={state} />
    </div>
  )
}

export default function AdminEnvironmentVariables() {
  const [status, setStatus] = useState(null)
  const [values, setValues] = useState({})
  const [targets, setTargets] = useState(['vercel', 'github'])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)

  const loadStatus = useCallback(async () => {
    setLoading(true)
    try {
      const body = await callAdminApi('/api/admin/environment', { action: 'status' })
      setStatus(body)
    } catch (error) {
      setStatus(null)
      setNotice({ tone: 'danger', text: error.message || 'Environment status is unavailable.' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadStatus()
  }, [loadStatus])

  const runtimeValues = useMemo(
    () => status?.variables?.filter((item) => item.server === 'configured').length || 0,
    [status],
  )
  const availableTargets = useMemo(
    () => ['vercel', 'github'].filter((target) => status?.providers?.[target]?.state === 'ready'),
    [status],
  )

  const toggleTarget = (target) => {
    setTargets((current) => current.includes(target)
      ? current.filter((value) => value !== target)
      : [...current, target])
  }

  const sync = async (action) => {
    const enteredValues = Object.fromEntries(
      Object.entries(values).filter(([, value]) => typeof value === 'string' && value.trim()),
    )
    if (action === 'sync' && !Object.keys(enteredValues).length) {
      setNotice({ tone: 'warning', text: 'Enter at least one value to sync. Blank fields are left unchanged.' })
      return
    }
    const selectedTargets = targets.filter((target) => availableTargets.includes(target))
    if (!selectedTargets.length) {
      setNotice({ tone: 'warning', text: 'Select at least one connected provider.' })
      return
    }

    const names = action === 'sync' ? Object.keys(enteredValues) : ['configured server variables']
    const targetLabels = selectedTargets.map((target) => status?.providers?.[target]?.label || target).join(' and ')
    if (!window.confirm(`Sync ${names.join(', ')} to ${targetLabels}? Stored values cannot be read back or rolled back here. Vercel changes take effect after a new deployment.`)) return

    setBusy(true)
    setNotice(null)
    try {
      const body = await callAdminApi('/api/admin/environment', {
        action,
        ...(action === 'sync' ? { values: enteredValues } : {}),
        targets: selectedTargets,
      })
      setNotice({ tone: 'success', text: body.message || 'Database variables synced.' })
    } catch (error) {
      setNotice({ tone: 'danger', text: error.message || 'One or more provider updates failed.' })
    } finally {
      if (action === 'sync') setValues({})
      setBusy(false)
      await loadStatus()
    }
  }

  return (
    <AdminCard
      title="Database variables (.env)"
      description="Check database-variable presence and write new values to Vercel Production or GitHub Actions. Existing values are never read back or displayed."
      actions={
        <AdminActionButton tone="outline" onClick={loadStatus} disabled={loading || busy} icon={loading ? LoaderCircle : RefreshCw}>
          Refresh
        </AdminActionButton>
      }
    >
      <div className="space-y-4">
        <AdminNotice tone="info">
          This panel does not edit local .env files. Blank inputs leave provider values unchanged. Server-only values are encrypted by Vercel and GitHub; syncing does not trigger a deployment.
        </AdminNotice>

        {notice && <AdminNotice tone={notice.tone}>{notice.text}</AdminNotice>}

        {status?.providers && (
          <div className="grid gap-3 md:grid-cols-3">
            {['vercel', 'github', 'supabaseEdge'].map((provider) => {
              const details = status.providers[provider]
              const tone = details.state === 'ready' || details.state === 'managed'
                ? 'success'
                : details.state === 'error'
                  ? 'danger'
                  : 'warning'
              return (
                <div key={provider} className="rounded-xl border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground">{details.label}</p>
                    <AdminPill tone={tone}>
                      {details.state === 'ready' ? 'Connected' : details.state === 'managed' ? 'Platform-managed' : details.state === 'error' ? 'Check access' : 'Not configured'}
                    </AdminPill>
                  </div>
                  {details.missingSettings?.length > 0 && (
                    <p className="mt-2 text-xs text-amber-900">Missing server setting: {details.missingSettings.join(', ')}</p>
                  )}
                  {details.error && <p className="mt-2 text-xs text-destructive">{details.error}</p>}
                  {details.message && <p className="mt-2 text-xs text-muted-foreground">{details.message}</p>}
                </div>
              )
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm font-semibold text-foreground">Provider destinations</p>
          {[
            ['vercel', 'Vercel Production'],
            ['github', 'GitHub Actions'],
          ].map(([target, label]) => {
            const enabled = availableTargets.includes(target)
            return (
              <label key={target} className={`flex items-center gap-2 text-sm ${enabled ? 'text-foreground' : 'text-muted-foreground'}`}>
                <input
                  type="checkbox"
                  checked={enabled && targets.includes(target)}
                  disabled={!enabled || busy}
                  onChange={() => toggleTarget(target)}
                  className="h-4 w-4 rounded border-border accent-primary"
                />
                {label}
              </label>
            )
          })}
        </div>

        <ul className="space-y-3">
          {(status?.variables || []).map((variable) => (
            <li key={variable.key} className="rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <code className="text-xs font-semibold text-foreground">{variable.key}</code>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {variable.label}
                  </p>
                </div>
                <label className="flex w-full max-w-md flex-col gap-1 text-xs text-muted-foreground sm:w-auto">
                  New value (optional)
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={values[variable.key] || ''}
                    onChange={(event) => setValues((current) => ({ ...current, [variable.key]: event.target.value }))}
                    placeholder="Leave blank to keep current"
                    aria-label={`New value for ${variable.key}`}
                    className="min-w-0 rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs text-foreground"
                  />
                </label>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                <StatusItem label="Workspace server" state={variable.server} />
                <StatusItem label="Vercel Production" state={variable.vercel} />
                <StatusItem label="GitHub Actions" state={variable.github} />
                <StatusItem label="Supabase Edge" state={variable.supabaseEdge} />
              </div>
            </li>
          ))}
        </ul>

        {loading && !status && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="h-4 w-4 animate-spin" /> Checking provider configuration…
          </p>
        )}

        {!loading && !status && <AdminNotice tone="danger">Database variable status could not be loaded. Refresh to try again.</AdminNotice>}

        <div className="flex flex-wrap gap-2">
          <AdminActionButton
            onClick={() => sync('sync')}
            busy={busy}
            disabled={loading || !availableTargets.some((target) => targets.includes(target))}
            icon={busy ? LoaderCircle : Upload}
          >
            {busy ? 'Syncing…' : 'Save entered values'}
          </AdminActionButton>
          <AdminActionButton
            tone="outline"
            onClick={() => sync('sync-runtime')}
            busy={busy}
            disabled={loading || runtimeValues === 0 || !availableTargets.some((target) => targets.includes(target))}
            icon={busy ? LoaderCircle : Database}
          >
            Sync current server values
          </AdminActionButton>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4" /> No secret values are returned to this page.
          </span>
        </div>
      </div>
    </AdminCard>
  )
}
