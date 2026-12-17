import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/authContextState'
import { appwriteData, isAppwriteAuthEnabled } from '../lib/appwrite'
import { clearVerificationBadgeCache } from './chat/verificationBadgeState'
import { SegmentedControl } from './ui/Widgets'
import { SkeletonBlock } from './LoadingExperience'
import { useLoadingPresentation } from '../hooks/useLoadingPresentation'

// Client-side narrowing of the loaded page of members. The search box filters
// server-side (the directory can be far larger than one page), so this only
// has to answer "which of the members I already have are admins / premium".
const ROLE_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'admins', label: 'Workspace team' },
  { id: 'premium', label: 'Premium' },
]

export default function AdminMemberManager() {
  const { user } = useAuth()
  const [members, setMembers] = useState([])
  const [admins, setAdmins] = useState(new Set())
  const [premium, setPremium] = useState(new Set())
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState('')
  const loadingPresentation = useLoadingPresentation(loading)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      if (isAppwriteAuthEnabled()) {
        const { members: rows, admins: roles, premium: premiums } = await appwriteData('admin.members.list', { query })
        setMembers(rows || [])
        setAdmins(new Set((roles || []).map((role) => role.user_id)))
        setPremium(new Set((premiums || []).map((row) => row.user_id)))
        setMsg('')
        return
      }
      if (!supabase) throw new Error('The database is not configured.')
      let q = supabase.from('members').select('id, member_id, first_name, last_name, full_name, email, email_verified, bio, created_at').order('created_at', { ascending: false }).limit(100)
      const term = query.trim()
      if (term) q = q.or(`full_name.ilike.%${term.replace(/[%,()]/g, '')}%,email.ilike.%${term.replace(/[%,()]/g, '')}%,member_id.ilike.%${term.replace(/[%,()]/g, '')}%`)
      const [{ data, error }, roles, premiums] = await Promise.all([
        q,
        supabase.rpc('admin_list_admins'),
        supabase.from('premium_members').select('user_id'),
      ])
      if (error) throw error
      if (roles.error) throw roles.error
      if (premiums.error) throw premiums.error
      setMembers(data || [])
      setAdmins(new Set((roles.data || []).map((r) => r.user_id)))
      setPremium(new Set((premiums.data || []).map((r) => r.user_id)))
    } catch (error) {
      setMsg(error.message || 'Could not load members.')
    } finally {
      setLoading(false)
    }
  }, [query])

  useEffect(() => { load() }, [load])

  const run = async (fn, ok) => {
    setBusy(true); setMsg('')
    try {
      await fn()
      setMsg(ok)
      setEditing(null)
      await load()
    } catch (error) {
      setMsg(error.message || 'The member action failed.')
    } finally {
      setBusy(false)
    }
  }

  const updateMember = (member) => isAppwriteAuthEnabled()
    ? appwriteData('admin.member.update', {
      memberId: member.id,
      firstName: editing.first_name,
      lastName: editing.last_name,
      bio: editing.bio,
    })
    : supabase.rpc('admin_update_member', {
      _member_id: member.id,
      _first_name: editing.first_name,
      _last_name: editing.last_name,
      _bio: editing.bio,
    }).then(({ error }) => { if (error) throw error })

  const setAdminRole = (memberId, grant) => isAppwriteAuthEnabled()
    ? appwriteData('admin.role.set', { memberId, grant })
    : supabase.rpc('admin_set_admin_role', { _user_id: memberId, _grant: grant })
      .then(({ error }) => { if (error) throw error })

  // Premium Member status is the only way to earn the blue badge. It is granted
  // here, by an admin, and every change is recorded in the admin audit log.
  const setPremiumStatus = async (memberId, grant) => {
    if (isAppwriteAuthEnabled()) await appwriteData('admin.premium.set', { memberId, grant })
    else {
      const { error } = await supabase.rpc('admin_set_premium_member', { _user_id: memberId, _grant: grant })
      if (error) throw error
    }
    clearVerificationBadgeCache(memberId)
  }

  // The visible slice of the already-loaded page. Kept out of the render body
  // so a keystroke in the search box does not re-filter every member row.
  const visibleMembers = useMemo(() => {
    if (roleFilter === 'admins') return members.filter((member) => admins.has(member.id))
    if (roleFilter === 'premium') return members.filter((member) => premium.has(member.id))
    return members
  }, [members, admins, premium, roleFilter])

  return (
    <section className="nx-card mt-8 rounded-[24px] border border-border bg-card p-6 text-card-foreground shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Manage members</h2>
          <p className="mt-1 text-sm text-muted-foreground">Edit profiles, give or remove workspace access, and grant the blue Premium Member badge. Badges are never assigned automatically.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Filter members by role"
            value={roleFilter}
            onChange={setRoleFilter}
            options={ROLE_FILTERS}
          />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email or ID"
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm sm:w-64" />
        </div>
      </div>
      {msg && <p className="mt-3 text-sm text-muted-foreground">{msg}</p>}
      {loadingPresentation.visible && (
        <div
          role="status"
          aria-label="Loading members"
          aria-busy="true"
          className={`mt-4 space-y-3 ${loadingPresentation.exiting ? 'motion-safe:animate-[loading-splash-exit_180ms_ease-in_forwards]' : ''}`}
        >
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex items-center gap-3 rounded-2xl border border-border bg-muted/40 p-4">
              <div className="min-w-0 flex-1 space-y-2">
                <SkeletonBlock className="h-4 w-2/5" />
                <SkeletonBlock className="h-3 w-3/5" />
              </div>
              <SkeletonBlock className="h-8 w-24" />
              <SkeletonBlock className="hidden h-8 w-20 sm:block" />
            </div>
          ))}
        </div>
      )}
      <div className={`mt-4 space-y-3 ${loadingPresentation.visible ? 'hidden' : ''}`}>
        {visibleMembers.map((m) => {
          const isAdmin = admins.has(m.id)
          const isPremium = premium.has(m.id)
          const isSelf = m.id === user?.id
          if (editing?.id === m.id) {
            return (
              <div key={m.id} className="space-y-2 rounded-2xl border border-border bg-muted/40 p-4">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input className="rounded-xl border border-input bg-background px-3 py-2 text-sm" value={editing.first_name} onChange={(e) => setEditing({ ...editing, first_name: e.target.value })} placeholder="First name" />
                  <input className="rounded-xl border border-input bg-background px-3 py-2 text-sm" value={editing.last_name} onChange={(e) => setEditing({ ...editing, last_name: e.target.value })} placeholder="Last name" />
                </div>
                <textarea className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" rows={2} maxLength={500} value={editing.bio} onChange={(e) => setEditing({ ...editing, bio: e.target.value })} placeholder="Bio" />
                <div className="flex gap-2">
                  <button disabled={busy} className="rounded-xl bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                    onClick={() => run(() => updateMember(m), 'Member updated.')}>Save</button>
                  <button className="rounded-xl border border-border px-3 py-2 text-sm" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </div>
            )
          }
          return (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-muted/40 p-4">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1 font-semibold">
                  <Link to={`/admin/users/${m.id}/conversations`} className="truncate hover:underline focus-visible:underline">
                    {m.full_name || m.member_id}
                  </Link>
                  {isAdmin && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary">Workspace team</span>}
                  {isPremium && <span className="rounded-full bg-badge-blue/15 px-2 py-0.5 text-xs text-badge-blue">Premium</span>}
                </p>
                <p className="truncate text-sm text-muted-foreground">{m.email} · #{m.member_id} · {m.email_verified ? 'email confirmed' : 'email not confirmed'}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to={`/admin/users/${m.id}/conversations`} className="rounded-xl border border-border px-3 py-1.5 text-sm hover:bg-muted">Conversations</Link>
                <button className="rounded-xl border border-border px-3 py-1.5 text-sm" onClick={() => setEditing({ id: m.id, first_name: m.first_name || '', last_name: m.last_name || '', bio: m.bio || '' })}>Edit</button>
                <button disabled={busy} className="rounded-xl border border-border px-3 py-1.5 text-sm disabled:opacity-50"
                  onClick={() => { if (window.confirm(isPremium ? 'Remove Premium Member status and the blue badge?' : 'Grant Premium Member status and the blue badge?')) run(() => setPremiumStatus(m.id, !isPremium), isPremium ? 'Premium Member status removed.' : 'Premium Member status granted.') }}>
                  {isPremium ? 'Remove Premium' : 'Make Premium'}
                </button>
                {!isSelf && (
                  <button disabled={busy} className="rounded-xl border border-border px-3 py-1.5 text-sm disabled:opacity-50"
                    onClick={() => { if (window.confirm(isAdmin ? 'Remove workspace access?' : 'Give this member workspace access?')) run(() => setAdminRole(m.id, !isAdmin), isAdmin ? 'Workspace access removed.' : 'Workspace access granted.') }}>
                    {isAdmin ? 'Remove workspace access' : 'Grant workspace access'}
                  </button>
                )}
              </div>
            </div>
          )
        })}
        {!visibleMembers.length && (
          <p className="text-sm text-muted-foreground">
            {roleFilter === 'all' ? 'No members found.' : 'No members match this filter.'}
          </p>
        )}
      </div>
    </section>
  )
}
