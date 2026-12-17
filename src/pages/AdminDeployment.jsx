import { useCallback, useEffect, useState } from 'react'
import { LoaderCircle, RefreshCw, Rocket, RotateCcw, Settings2 } from 'lucide-react'
import AdminDeployPanel from '../components/AdminDeployPanel'
import AdminEnvironmentVariables from '../components/admin/AdminEnvironmentVariables'
import { callAdminApi } from '../lib/adminApi'
import {
  AdminActionButton,
  AdminCard,
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminPill,
  formatDateTime,
} from '../components/admin/AdminUI'

const STATE_TONES = {
  READY: 'success',
  BUILDING: 'info',
  QUEUED: 'info',
  INITIALIZING: 'info',
  ERROR: 'danger',
  CANCELED: 'warning',
}

function ConfigRow({ label, configured }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2 text-sm">
      <span className="font-mono text-xs text-muted-foreground">{label}</span>
      <AdminPill tone={configured ? 'success' : 'warning'}>{configured ? 'Configured' : 'Not set'}</AdminPill>
    </li>
  )
}

// Production deployment page: pipeline management (trigger + live progress),
// environment configuration status, deployment history and rollback.
export default function AdminDeployment() {
  const [config, setConfig] = useState(null)
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState('idle')
  const [rollingBack, setRollingBack] = useState(null)

  const loadHistory = useCallback(async () => {
    setLoading(true)
    try {
      const body = await callAdminApi('/api/admin/deploy', { action: 'history' })
      setHistory(body?.deployments || [])
      setMessage('')
    } catch (error) {
      setMessage(error?.message || 'Deployment history is unavailable.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    callAdminApi('/api/admin/deploy', { action: 'config' })
      .then((body) => { if (active) setConfig(body?.config || null) })
      .catch(() => { if (active) setConfig(null) })
    loadHistory()
    return () => { active = false }
  }, [loadHistory])

  const rollback = async (deployment) => {
    if (!window.confirm(`Roll production back to deployment ${deployment.id} (${deployment.commitSha?.slice(0, 7) || 'commit unknown'})?`)) return
    setRollingBack(deployment.id)
    setStatus('running')
    setMessage('')
    try {
      await callAdminApi('/api/admin/deploy', { action: 'rollback', deploymentId: deployment.id })
      setStatus('success')
      setMessage(`Production was rolled back to ${deployment.id}.`)
      await loadHistory()
    } catch (error) {
      setStatus('error')
      setMessage(error?.message || 'The rollback could not be started.')
    } finally {
      setRollingBack(null)
    }
  }

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Production deployment"
        description="Trigger a production deployment, watch it build live, review the deployment history and roll production back to a previous release when needed."
      />

      <AdminDeployPanel />

      <AdminCard
        title="Environment configuration"
        description="Server-side settings the deployment tooling relies on. Values are never shown."
        actions={<Settings2 className="h-4 w-4 text-muted-foreground" />}
      >
        {!config ? (
          <AdminEmptyState>Configuration status is unavailable.</AdminEmptyState>
        ) : (
          <ul className="divide-y divide-border">
            <ConfigRow label="GITHUB_DEPLOY_TOKEN" configured={config.github?.token} />
            <ConfigRow label="GITHUB_DEPLOY_REPO" configured={config.github?.repo} />
            <ConfigRow label={`Workflow: ${config.github?.workflow || '—'}`} configured={Boolean(config.github?.workflow)} />
            <ConfigRow label="VERCEL_TOKEN" configured={config.vercel?.token} />
            <ConfigRow label="VERCEL_PROJECT_ID" configured={config.vercel?.projectId} />
          </ul>
        )}
      </AdminCard>

      <AdminEnvironmentVariables />

      <AdminCard
        title="Deployment history"
        description="Recent production deployments, newest first."
        actions={
          <AdminActionButton tone="outline" onClick={loadHistory} disabled={loading} icon={loading ? LoaderCircle : RefreshCw}>
            Refresh
          </AdminActionButton>
        }
      >
        {message && <AdminNotice tone={status === 'error' ? 'danger' : status === 'success' ? 'success' : 'info'}>{message}</AdminNotice>}
        {loading ? (
          <p className="mt-3 text-sm text-muted-foreground">Loading history…</p>
        ) : history.length === 0 ? (
          <AdminEmptyState>No production deployments were reported.</AdminEmptyState>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {history.map((deployment, index) => (
              <li key={deployment.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    {index === 0 && <AdminPill tone="info">Current</AdminPill>}
                    <span className="font-mono">{deployment.commitSha?.slice(0, 7) || deployment.id}</span>
                    <AdminPill tone={STATE_TONES[String(deployment.state).toUpperCase()] || 'neutral'}>{deployment.state}</AdminPill>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {formatDateTime(deployment.createdAt)}
                    {deployment.commitMessage ? ` · ${deployment.commitMessage}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {deployment.url && (
                    <a href={deployment.url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">
                      Open
                    </a>
                  )}
                  {index !== 0 && (
                    <AdminActionButton
                      tone="outline"
                      onClick={() => rollback(deployment)}
                      busy={rollingBack === deployment.id}
                      disabled={Boolean(rollingBack)}
                      icon={rollingBack === deployment.id ? LoaderCircle : RotateCcw}
                    >
                      Roll back
                    </AdminActionButton>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </AdminCard>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Rocket className="h-3.5 w-3.5" /> Triggering deploys builds the main branch the same way a push to main does; rollback promotes a previously-ready production deployment.
      </p>
    </div>
  )
}
