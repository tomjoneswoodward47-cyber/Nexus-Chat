import { useCallback, useEffect, useState } from 'react'
import { Wrench, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/authContextState'
import {
  DEFAULT_MAINTENANCE,
  addMaintenanceTarget,
  isMaintenanceAvailable,
  listMaintenanceTargets,
  normalizeMaintenance,
  removeMaintenanceTarget,
  setMaintenanceSetting,
} from '../lib/maintenance'
import { createSystemNotification } from '../lib/systemNotifications'
import {
  AdminActionButton,
  AdminCard,
  AdminEmptyState,
  AdminNotice,
  AdminPill,
  formatDateTime,
} from '../components/admin/AdminUI'

// Application maintenance mode controls. A global switch takes the whole app
// offline; per-member targets lock named accounts. Enabling either state
// publishes a matching system notification so members are told why the app is
// unavailable. Admins always keep access (see MaintenanceGate).
export default function AdminAppMaintenancePanel() {
  const { user } = useAuth()
  const [setting, setSetting] = useState(DEFAULT_MAINTENANCE)
  const [targets, setTargets] = useState([])
  const [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [form, setForm] = useState({ title: '', message: '', eta: '' })
  const [targetForm, setTargetForm] = useState({ userId: '', reason: '' })

  const load = useCallback(async () => {
    if (!isMaintenanceAvailable()) { setLoading(false); return }
    setLoading(true)
    setError('')
    try {
      const [settingResult, targetRows, memberRows] = await Promise.all([
        supabase.from('app_settings').select('value').eq('key', 'maintenance').maybeSingle(),
        listMaintenanceTargets(),
        supabase.from('members').select('id, member_id, full_name, email').order('created_at', { ascending: false }).limit(300),
      ])
      if (settingResult.error) throw settingResult.error
      const normalized = normalizeMaintenance(settingResult.data?.value)
      setSetting(normalized)
      setForm({ title: normalized.title, message: normalized.message, eta: normalized.eta })
      setTargets(targetRows)
      setMembers(memberRows.data || [])
    } catch (err) {
      setError(err?.message || 'Maintenance state could not be loaded.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const publishAnnouncement = async (message) => {
    try {
      await createSystemNotification({
        title: 'Scheduled maintenance',
        body: message || 'Nexus Chat is temporarily unavailable for maintenance. We will be back shortly.',
        category: 'maintenance',
        level: 'warning',
        isPublished: true,
        createdBy: user?.id || null,
      })
    } catch {
      // The lock still applies even if the announcement cannot be written.
    }
  }

  const setGlobal = async (enabled) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await setMaintenanceSetting({
        enabled,
        title: form.title,
        message: form.message,
        eta: form.eta,
        updatedBy: user?.id || null,
      })
      setSetting(next)
      if (enabled) await publishAnnouncement(form.message)
      setNotice(enabled ? 'Maintenance enabled. Members are locked out until you disable it.' : 'Maintenance disabled. Members can use the app again.')
    } catch (err) {
      setError(err?.message || 'The maintenance state could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const addTarget = async (event) => {
    event.preventDefault()
    if (!targetForm.userId) { setError('Choose a member to put under maintenance.'); return }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await addMaintenanceTarget({ userId: targetForm.userId, reason: targetForm.reason, createdBy: user?.id || null })
      setTargetForm({ userId: '', reason: '' })
      setNotice('Member added to maintenance.')
      await load()
    } catch (err) {
      setError(err?.message || 'The member could not be added to maintenance.')
    } finally {
      setBusy(false)
    }
  }

  const removeTarget = async (userId) => {
    try {
      await removeMaintenanceTarget(userId)
      await load()
    } catch (err) {
      setError(err?.message || 'The member could not be removed from maintenance.')
    }
  }

  const memberLabel = (id) => {
    const member = members.find((entry) => entry.id === id)
    return member ? (member.full_name || member.email || member.member_id || id) : id
  }

  return (
    <AdminCard
      title="Application maintenance"
      description="Take the whole app offline or lock named members while you work on the tree. Admins always keep access."
      actions={<AdminPill tone={setting.enabled ? 'warning' : 'success'}>{setting.enabled ? 'Maintenance on' : 'Live'}</AdminPill>}
    >
      {error && <AdminNotice tone="danger">{error}</AdminNotice>}
      {notice && <div className="mb-3"><AdminNotice tone="success">{notice}</AdminNotice></div>}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="space-y-6">
          <div className="space-y-3">
            <p className="text-sm font-medium text-foreground">Global maintenance</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                value={form.title}
                onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                placeholder="Notice title (e.g. Upgrading messaging)"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <input
                value={form.eta}
                onChange={(event) => setForm((prev) => ({ ...prev, eta: event.target.value }))}
                placeholder="Expected back (e.g. ~30 minutes)"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <textarea
              value={form.message}
              onChange={(event) => setForm((prev) => ({ ...prev, message: event.target.value }))}
              rows={3}
              placeholder="Tell members what is happening and when you expect to be back."
              className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <div className="flex flex-wrap items-center gap-3">
              <AdminActionButton icon={Wrench} busy={busy} disabled={setting.enabled} onClick={() => setGlobal(true)}>
                Enable maintenance
              </AdminActionButton>
              <AdminActionButton tone="outline" busy={busy} disabled={!setting.enabled} onClick={() => setGlobal(false)}>
                Disable maintenance
              </AdminActionButton>
              {setting.enabled && (
                <span className="text-xs text-muted-foreground">
                  Enabled{setting.startedAt ? ` ${formatDateTime(setting.startedAt)}` : ''}
                </span>
              )}
            </div>
          </div>

          <div className="border-t border-border pt-5">
            <p className="text-sm font-medium text-foreground">Targeted members</p>
            <p className="mt-1 text-xs text-muted-foreground">Lock individual accounts without taking the whole app offline.</p>
            <form onSubmit={addTarget} className="mt-3 flex flex-wrap items-center gap-2">
              <select
                value={targetForm.userId}
                onChange={(event) => setTargetForm((prev) => ({ ...prev, userId: event.target.value }))}
                className="min-w-[12rem] flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="">Select a member…</option>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.full_name || member.email || member.member_id || member.id}
                  </option>
                ))}
              </select>
              <input
                value={targetForm.reason}
                onChange={(event) => setTargetForm((prev) => ({ ...prev, reason: event.target.value }))}
                placeholder="Reason (optional)"
                className="min-w-[10rem] flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <AdminActionButton type="submit" icon={Plus} busy={busy}>Add</AdminActionButton>
            </form>

            <div className="mt-4">
              {targets.length ? (
                <ul className="divide-y divide-border">
                  {targets.map((target) => (
                    <li key={target.user_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{memberLabel(target.user_id)}</p>
                        <p className="text-xs text-muted-foreground">
                          {target.reason ? `${target.reason} · ` : ''}added {formatDateTime(target.created_at)}
                        </p>
                      </div>
                      <AdminActionButton tone="danger" icon={Trash2} onClick={() => removeTarget(target.user_id)}>Remove</AdminActionButton>
                    </li>
                  ))}
                </ul>
              ) : (
                <AdminEmptyState>No members are under maintenance.</AdminEmptyState>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminCard>
  )
}
