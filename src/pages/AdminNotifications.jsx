import { useCallback, useEffect, useMemo, useState } from 'react'
import { Megaphone, Send, Trash2 } from 'lucide-react'
import { useAuth } from '../lib/authContextState'
import {
  NOTIFICATION_BODY_MAX,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_LEVELS,
  NOTIFICATION_TITLE_MAX,
  createSystemNotification,
  deleteSystemNotification,
  isSystemNotificationsAvailable,
  listSystemNotifications,
  updateSystemNotification,
} from '../lib/systemNotifications'
import {
  AdminActionButton,
  AdminCard,
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminPill,
  formatDateTime,
} from '../components/admin/AdminUI'

const LEVEL_PILL = { info: 'info', success: 'success', warning: 'warning', critical: 'danger' }

function schemaErrorMessage(error) {
  const text = String(error?.message || '')
  if (/PGRST20\d/.test(text) || /schema cache/i.test(text) || /does not exist/i.test(text)) {
    return 'The notifications tables are not available yet. Apply the latest migration (system_notifications_and_maintenance) and reload the schema cache.'
  }
  return text || 'Something went wrong.'
}

export default function AdminNotifications() {
  const { user } = useAuth()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [form, setForm] = useState({
    title: '',
    body: '',
    category: 'announcement',
    level: 'info',
    ctaLabel: '',
    ctaUrl: '',
    isPublished: true,
  })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await listSystemNotifications({ includeUnpublished: true })
      setItems(data)
    } catch (err) {
      setError(schemaErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const update = (patch) => setForm((prev) => ({ ...prev, ...patch }))

  const submit = async (event) => {
    event.preventDefault()
    if (!form.title.trim()) { setNotice(''); setError('A title is required.'); return }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await createSystemNotification({ ...form, createdBy: user?.id || null })
      setForm({ title: '', body: '', category: 'announcement', level: 'info', ctaLabel: '', ctaUrl: '', isPublished: true })
      setNotice('Notification published. Members will see it in their System notifications.')
      await load()
    } catch (err) {
      setError(schemaErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const togglePublish = async (item) => {
    try {
      await updateSystemNotification(item.id, { isPublished: !item.isPublished })
      await load()
    } catch (err) {
      setError(schemaErrorMessage(err))
    }
  }

  const remove = async (item) => {
    try {
      await deleteSystemNotification(item.id)
      await load()
    } catch (err) {
      setError(schemaErrorMessage(err))
    }
  }

  const available = isSystemNotificationsAvailable()
  const publishedCount = useMemo(() => items.filter((item) => item.isPublished).length, [items])

  return (
    <div className="space-y-8">
      <AdminPageHeader
        eyebrow="Member communications"
        title="System notifications"
        description="Publish app-wide announcements — app version updates, planned maintenance, security notices — to every member's System notifications surface."
        actions={<AdminPill tone="info">{publishedCount} published</AdminPill>}
      />

      {!available && <AdminNotice tone="warning">The database is not connected, so notifications cannot be published.</AdminNotice>}
      {error && <AdminNotice tone="danger">{error}</AdminNotice>}
      {notice && <AdminNotice tone="success">{notice}</AdminNotice>}

      <AdminCard title="Compose notification" description="Titles and bodies are trimmed to the schema limits; links must be same-origin paths or http(s) URLs.">
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="notif-title">Title</label>
            <input
              id="notif-title"
              value={form.title}
              onChange={(event) => update({ title: event.target.value })}
              maxLength={NOTIFICATION_TITLE_MAX}
              placeholder="What is this about?"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="notif-body">Message</label>
            <textarea
              id="notif-body"
              value={form.body}
              onChange={(event) => update({ body: event.target.value })}
              rows={4}
              maxLength={NOTIFICATION_BODY_MAX}
              placeholder="Share the details members need."
              className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="notif-category">Category</label>
              <select
                id="notif-category"
                value={form.category}
                onChange={(event) => update({ category: event.target.value })}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              >
                {NOTIFICATION_CATEGORIES.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="notif-level">Priority</label>
              <select
                id="notif-level"
                value={form.level}
                onChange={(event) => update({ level: event.target.value })}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              >
                {NOTIFICATION_LEVELS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="notif-cta-label">Link label (optional)</label>
              <input
                id="notif-cta-label"
                value={form.ctaLabel}
                onChange={(event) => update({ ctaLabel: event.target.value })}
                placeholder="Learn more"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="notif-cta-url">Link URL (optional)</label>
              <input
                id="notif-cta-url"
                value={form.ctaUrl}
                onChange={(event) => update({ ctaUrl: event.target.value })}
                placeholder="https://… or /app/settings"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={form.isPublished} onChange={(event) => update({ isPublished: event.target.checked })} className="h-4 w-4 rounded border-border" />
            Publish immediately
          </label>

          <div className="flex justify-end">
            <AdminActionButton type="submit" busy={saving} icon={Send} disabled={!available}>Publish notification</AdminActionButton>
          </div>
        </form>
      </AdminCard>

      <AdminCard title="Published & drafts" description="Toggle an item off to hide it from members without deleting it." actions={<Megaphone className="h-4 w-4 text-muted-foreground" />}>
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : items.length ? (
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                    {item.title}
                    <AdminPill tone={LEVEL_PILL[item.level] || 'neutral'}>{item.level}</AdminPill>
                    <AdminPill tone={item.isPublished ? 'success' : 'neutral'}>{item.isPublished ? 'Published' : 'Draft'}</AdminPill>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {NOTIFICATION_CATEGORIES.find((entry) => entry.id === item.category)?.label || 'Announcement'} · {formatDateTime(item.publishedAt)}
                  </p>
                  {item.body && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.body}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <AdminActionButton tone="outline" onClick={() => togglePublish(item)}>{item.isPublished ? 'Unpublish' : 'Publish'}</AdminActionButton>
                  <AdminActionButton tone="danger" icon={Trash2} onClick={() => remove(item)}>Delete</AdminActionButton>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <AdminEmptyState>No notifications have been published yet.</AdminEmptyState>
        )}
      </AdminCard>
    </div>
  )
}
