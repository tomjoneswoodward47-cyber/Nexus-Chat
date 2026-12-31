import { useCallback, useEffect, useState } from 'react'
import { Activity, CalendarClock, Database, HardDriveDownload, HeartPulse, RefreshCw, ShieldCheck } from 'lucide-react'
import AdminMaintenancePanel, { BuildAppScript } from '../components/AdminMaintenancePanel'
import AdminAppMaintenancePanel from '../components/AdminAppMaintenancePanel'
import { callAdminApi } from '../lib/adminApi'
import {
  AdminActionButton,
  AdminCard,
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminPill,
  AdminStatCard,
  formatDateTime,
} from '../components/admin/AdminUI'

function formatBytes(bytes) {
  if (bytes == null || Number.isNaN(Number(bytes))) return '—'
  const value = Number(bytes)
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let index = 0
  let size = value
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1 }
  return `${size.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

// DB Maintenance page: health monitoring, backup operations, optimisation tools
// and the maintenance schedule.
export default function AdminMaintenance() {
  const [health, setHealth] = useState(null)
  const [healthLoading, setHealthLoading] = useState(true)
  const [healthError, setHealthError] = useState('')
  const [backupStatus, setBackupStatus] = useState('idle')
  const [backupMessage, setBackupMessage] = useState('')
  const [lastChecked, setLastChecked] = useState(null)

  const loadHealth = useCallback(async () => {
    setHealthLoading(true)
    setHealthError('')
    try {
      const body = await callAdminApi('/api/admin/maintenance', { action: 'health' })
      setHealth(body?.health || null)
      setLastChecked(new Date().toISOString())
    } catch (error) {
      setHealthError(error?.message || 'Database health is unavailable.')
    } finally {
      setHealthLoading(false)
    }
  }, [])

  useEffect(() => { loadHealth() }, [loadHealth])

  const runBackup = async () => {
    setBackupStatus('running')
    setBackupMessage('')
    try {
      await callAdminApi('/api/admin/maintenance', { action: 'backup' })
      setBackupStatus('success')
      setBackupMessage('The nightly backup workflow was dispatched. It will run in GitHub Actions.')
    } catch (error) {
      setBackupStatus('error')
      setBackupMessage(error?.message || 'The backup could not be dispatched.')
    }
  }

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Database & app maintenance"
        description="Monitor database health, run the atomic RLS policy refresh, trigger a logical backup, review the maintenance schedule, and take the app offline while you work on the tree."
        actions={<AdminActionButton tone="outline" onClick={loadHealth} busy={healthLoading} icon={healthLoading ? RefreshCw : RefreshCw}>Re-check health</AdminActionButton>}
      />

      <BuildAppScript />

      <AdminAppMaintenancePanel />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard label="Database size" value={health ? formatBytes(health.databaseSizeBytes) : '—'} icon={Database} tone="info" />
        <AdminStatCard label="Active connections" value={health?.connectionCount ?? '—'} icon={Activity} />
        <AdminStatCard label="Public tables" value={health?.tables?.length ?? '—'} icon={HeartPulse} tone="success" />
        <AdminStatCard label="Last checked" value={lastChecked ? formatDateTime(lastChecked).split(',')[0] : '—'} icon={ShieldCheck} hint={lastChecked ? formatDateTime(lastChecked) : ''} />
      </div>

      <AdminCard title="Health monitoring" description="Live database statistics measured through the server's privileged connection.">
        {healthError && <AdminNotice tone="danger">{healthError}</AdminNotice>}
        {healthLoading && !health ? (
          <p className="text-sm text-muted-foreground">Sampling…</p>
        ) : health ? (
          <>
            <p className="mb-3 text-xs text-muted-foreground">Server: {health.serverVersion || 'unknown'}</p>
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Table</th>
                    <th className="px-3 py-2 text-right font-medium">Estimated rows</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(health.tables || []).map((table) => (
                    <tr key={table.name}>
                      <td className="px-3 py-2 font-mono text-xs text-foreground">{table.name}</td>
                      <td className="px-3 py-2 text-right text-foreground">{Number(table.rows || 0).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <AdminEmptyState>No health data available.</AdminEmptyState>
        )}
      </AdminCard>

      <AdminMaintenancePanel />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AdminCard title="Backup operations" description="Dispatch the nightly logical backup and rehearse restores.">
          <div className="flex flex-wrap items-center gap-3">
            <AdminActionButton onClick={runBackup} busy={backupStatus === 'running'} icon={HardDriveDownload}>
              {backupStatus === 'running' ? 'Dispatching…' : 'Run backup now'}
            </AdminActionButton>
          </div>
          {backupMessage && (
            <div className="mt-3">
              <AdminNotice tone={backupStatus === 'error' ? 'danger' : 'success'}>{backupMessage}</AdminNotice>
            </div>
          )}
          <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
            <li>• Restores are rehearsed automatically after every backup (checksum + replay-shape checks).</li>
            <li>• A staleness circuit alarms if no successful backup is seen within the expected window.</li>
          </ul>
        </AdminCard>

        <AdminCard title="Maintenance schedule" description="Automated jobs that keep the platform healthy." actions={<CalendarClock className="h-4 w-4 text-muted-foreground" />}>
          <ul className="space-y-3 text-sm">
            <li className="flex items-center justify-between gap-3">
              <span className="text-foreground">Nightly database backup</span>
              <AdminPill tone="info">02:23 UTC daily</AdminPill>
            </li>
            <li className="flex items-center justify-between gap-3">
              <span className="text-foreground">Backup staleness check</span>
              <AdminPill tone="success">Continuous</AdminPill>
            </li>
            <li className="flex items-center justify-between gap-3">
              <span className="text-foreground">RLS policy refresh</span>
              <AdminPill tone="neutral">On demand</AdminPill>
            </li>
          </ul>
        </AdminCard>
      </div>
    </div>
  )
}
