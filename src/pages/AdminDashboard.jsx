import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  CheckCircle2,
  Database,
  MessageSquare,
  Rss,
  ShieldCheck,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react'
import { useAuth } from '../lib/authContextState'
import { supabase } from '../lib/supabase'
import { appwriteData, isAppwriteAuthEnabled } from '../lib/appwrite'
import { adminAuthHeader } from '../lib/adminApi'
import {
  AdminCard,
  AdminEmptyState,
  AdminPageHeader,
  AdminPill,
  AdminStatCard,
  formatRelative,
  formatDateTime,
} from '../components/admin/AdminUI'

const QUICK_ACTIONS = [
  { to: '/admin/schemas', label: 'Run a DB script', icon: Database },
  { to: '/admin/deployment', label: 'Production deployment', icon: Activity },
  { to: '/admin/maintenance', label: 'Database maintenance', icon: Wrench },
  { to: '/admin/verification', label: 'Review ID checks', icon: ShieldCheck },
]

async function countOf(table, apply) {
  let query = supabase.from(table).select('id', { count: 'exact', head: true })
  if (apply) query = apply(query)
  const { count, error } = await query
  if (error) throw error
  return count ?? 0
}

// The admin landing surface: real-time operational metrics, a system health
// summary, the latest activity, and quick actions into every workflow. It never
// renders member chrome — AdminLayout owns the shell.
export default function AdminDashboard() {
  const { user } = useAuth()
  const [metrics, setMetrics] = useState(null)
  const [members, setMembers] = useState([])
  const [messages, setMessages] = useState([])
  const [health, setHealth] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    if (!isAppwriteAuthEnabled() && !supabase) {
      setError('The database is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
      setLoading(false)
      return
    }
    try {
      if (isAppwriteAuthEnabled()) {
        const { members: recentMembers, messages: recentMessages, counts } = await appwriteData('admin.dashboard')
        setMembers(recentMembers || [])
        setMessages(recentMessages || [])
        setMetrics(counts || null)
      } else {
        const [memberCount, messageCount, pendingIds, openReports, recentMembers, recentMessages] = await Promise.all([
          countOf('members'),
          countOf('messages'),
          countOf('identity_verifications', (q) => q.eq('status', 'pending')),
          countOf('content_reports', (q) => q.eq('status', 'open')),
          supabase.from('members').select('id, member_id, full_name, created_at').order('created_at', { ascending: false }).limit(6),
          supabase.from('messages').select('id, chat_id, type, content, created_at').order('created_at', { ascending: false }).limit(6),
        ])
        if (recentMembers.error) throw recentMembers.error
        if (recentMessages.error) throw recentMessages.error
        setMetrics({ members: memberCount, messages: messageCount, pendingVerifications: pendingIds, openReports })
        setMembers(recentMembers.data || [])
        setMessages(recentMessages.data || [])
      }
    } catch (loadError) {
      setError(loadError?.message || 'Failed to load the dashboard.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // Health summary: the browser build's own config, plus a live probe of the
  // privileged diagnostics endpoint. It is best-effort and never blocks the
  // dashboard rendering.
  useEffect(() => {
    let active = true
    const probe = async () => {
      const browser = {
        supabase: Boolean(supabase),
        provider: isAppwriteAuthEnabled() ? 'appwrite' : 'supabase',
      }
      let server = null
      try {
        const response = await fetch('/api/admin/diagnostics', { headers: await adminAuthHeader() })
        const body = await response.json().catch(() => null)
        const missing = (body?.checks || []).filter((check) => !check.configured)
        server = { reachable: true, checked: (body?.checks || []).length, missing: missing.map((c) => c.key) }
      } catch {
        server = { reachable: false, checked: 0, missing: [] }
      }
      if (active) setHealth({ browser, server })
    }
    probe()
    return () => { active = false }
  }, [])

  const signedIn = user?.fullName || user?.nexusIdDisplay || user?.email || 'Administrator'

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Operations dashboard"
        description={`Signed in as ${signedIn}. Monitor platform activity, confirm system health, and jump straight into any administrative workflow.`}
      />

      {error && <AdminPill tone="danger">{error}</AdminPill>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard label="Members" value={loading ? '—' : (metrics?.members ?? 0)} icon={Users} hint="Registered accounts" />
        <AdminStatCard label="Messages" value={loading ? '—' : (metrics?.messages ?? 0)} icon={MessageSquare} hint="Sent across all chats" />
        <AdminStatCard label="Pending ID checks" value={loading ? '—' : (metrics?.pendingVerifications ?? 0)} icon={ShieldCheck} tone={metrics?.pendingVerifications ? 'warning' : 'success'} hint="Waiting on manual review" />
        <AdminStatCard label="Open reports" value={loading ? '—' : (metrics?.openReports ?? 0)} icon={Rss} tone={metrics?.openReports ? 'danger' : 'success'} hint="Unresolved content reports" />
      </div>

      <AdminCard title="System health" description="Browser configuration and the privileged server endpoint.">
        {!health ? (
          <p className="text-sm text-muted-foreground">Checking…</p>
        ) : (
          <ul className="space-y-2 text-sm">
            <HealthRow ok label="Database client" detail={`Provider: ${health.browser.provider}`} value={health.browser.supabase || isAppwriteAuthEnabled() ? 'Ready' : 'Missing'} />
            <HealthRow
              ok={health.server.reachable}
              label="Admin server functions"
              detail={health.server.reachable ? `${health.server.checked} settings inspected` : 'Not reachable from this site (expected in local preview)'}
              value={health.server.reachable ? (health.server.missing.length ? `${health.server.missing.length} missing` : 'All set') : 'Offline'}
            />
          </ul>
        )}
      </AdminCard>

      <AdminCard title="Quick actions" description="Shortcuts into the core administrative workflows." bodyClassName="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {QUICK_ACTIONS.map((action) => {
          const Icon = action.icon
          return (
            <Link
              key={action.to}
              to={action.to}
              className="flex items-center gap-3 rounded-xl border border-border px-4 py-3 text-sm font-medium text-foreground transition hover:border-primary/40 hover:bg-primary/5"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="h-4 w-4" />
              </span>
              {action.label}
            </Link>
          )
        })}
      </AdminCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AdminCard title="Latest members" description="Newest registrations.">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : members.length === 0 ? (
            <AdminEmptyState>No members yet.</AdminEmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {members.map((member) => (
                <li key={member.$id || member.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">{member.full_name || member.member_id || 'Member'}</p>
                    <p className="truncate text-xs text-muted-foreground">#{member.member_id || '—'}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground" title={formatDateTime(member.created_at || member.$createdAt)}>
                    {formatRelative(member.created_at || member.$createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>

        <AdminCard title="Recent activity" description="Latest chat messages across the platform.">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : messages.length === 0 ? (
            <AdminEmptyState>No activity yet.</AdminEmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {messages.map((message) => (
                <li key={message.$id || message.id} className="flex items-start justify-between gap-3 py-2.5">
                  <p className="min-w-0 truncate text-sm text-foreground">
                    {message.type === 'text' ? message.content : `(${message.type || 'media'}) ${message.content || ''}`}
                  </p>
                  <span className="shrink-0 text-xs text-muted-foreground" title={formatDateTime(message.created_at || message.$createdAt)}>
                    {formatRelative(message.created_at || message.$createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>
      </div>
    </div>
  )
}

function HealthRow({ ok, label, detail, value }) {
  return (
    // Mobile: the icon + label + pill share one line and the detail drops to a
    // full-width second line. From `sm` up the row collapses back to the single
    // line it has always had, with the label pinned to a 13rem column.
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" /> : <XCircle className="h-4 w-4 shrink-0 text-destructive" />}
      <span className="min-w-0 flex-1 truncate font-medium text-foreground sm:w-52 sm:flex-none">{label}</span>
      <span className="order-last w-full min-w-0 truncate text-muted-foreground sm:order-none sm:w-auto sm:flex-1">{detail}</span>
      <AdminPill tone={ok ? 'success' : 'danger'}>
        {value}
      </AdminPill>
    </li>
  )
}
