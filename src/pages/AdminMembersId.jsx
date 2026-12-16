import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Contact, Copy, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { appwriteData, isAppwriteAuthEnabled } from '../lib/appwrite'
import {
  AdminActionButton,
  AdminCard,
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminPill,
  formatDateTime,
} from '../components/admin/AdminUI'

const VERIFICATION_TONES = {
  approved: 'success',
  pending: 'warning',
  rejected: 'danger',
  none: 'neutral',
}

function CleanPill({ value }) {
  const key = value || 'none'
  return <AdminPill tone={VERIFICATION_TONES[key] || 'neutral'}>{key === 'none' ? 'Not submitted' : key}</AdminPill>
}

// Members ID page: the identity record of every member — Nexus member id,
// email confirmation state and identity-verification status — with lookup and
// copy controls, and a route into the fuller account/profile controls.
export default function AdminMembersId() {
  const [members, setMembers] = useState([])
  const [verifications, setVerifications] = useState(new Map())
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      if (isAppwriteAuthEnabled()) {
        const { members: rows } = await appwriteData('admin.members.list', { query })
        setMembers(rows || [])
        setVerifications(new Map())
      } else {
        let q = supabase
          .from('members')
          .select('id, member_id, full_name, email, email_verified, created_at')
          .order('created_at', { ascending: false })
          .limit(200)
        const term = query.trim().replace(/[%,()]/g, '')
        if (term) q = q.or(`full_name.ilike.%${term}%,email.ilike.%${term}%,member_id.ilike.%${term}%`)
        const [{ data, error: queryError }, { data: ids }] = await Promise.all([
          q,
          supabase.from('identity_verifications').select('user_id, status, created_at').order('created_at', { ascending: false }),
        ])
        if (queryError) throw queryError
        const latest = new Map()
        for (const row of ids || []) {
          if (!latest.has(row.user_id)) latest.set(row.user_id, row.status)
        }
        setMembers(data || [])
        setVerifications(latest)
      }
    } catch (loadError) {
      setError(loadError?.message || 'Could not load member identity records.')
    } finally {
      setLoading(false)
    }
  }, [query])

  useEffect(() => { load() }, [load])

  const verifiedCount = useMemo(
    () => members.filter((member) => verifications.get(member.id) === 'approved').length,
    [members, verifications],
  )

  const copyId = async (member) => {
    const value = member.member_id || member.id
    try {
      await navigator.clipboard?.writeText(String(value))
      setCopiedId(member.id)
      window.setTimeout(() => setCopiedId((current) => (current === member.id ? null : current)), 1500)
    } catch {
      // Clipboard access can be denied; the id is still visible on screen.
    }
  }

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Members ID"
        description="Identity records for every member: the immutable Nexus member id, email confirmation state and identity-verification status."
        actions={<AdminActionButton tone="outline" onClick={load} busy={loading} icon={loading ? RefreshCw : RefreshCw}>Refresh</AdminActionButton>}
      />

      <AdminCard
        title="Identity directory"
        description={`${members.length} record(s) · ${verifiedCount} verified`}
        actions={
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, email or ID"
              className="w-full rounded-xl border border-input bg-background py-2 pl-9 pr-3 text-sm text-foreground outline-none focus:border-primary sm:w-64"
            />
          </div>
        }
      >
        {error && <AdminNotice tone="danger">{error}</AdminNotice>}
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : members.length === 0 ? (
          <AdminEmptyState>No matching member records.</AdminEmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Member ID</th>
                  <th className="px-3 py-2 text-left font-medium">Name</th>
                  <th className="px-3 py-2 text-left font-medium">Email</th>
                  <th className="px-3 py-2 text-left font-medium">Email confirmed</th>
                  <th className="px-3 py-2 text-left font-medium">ID verification</th>
                  <th className="px-3 py-2 text-left font-medium">Registered</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {members.map((member) => (
                  <tr key={member.id} className="hover:bg-muted/30">
                    <td className="px-3 py-2 font-mono text-xs text-foreground">{member.member_id || '—'}</td>
                    <td className="px-3 py-2 text-foreground">{member.full_name || 'Member'}</td>
                    <td className="px-3 py-2 text-muted-foreground">{member.email || '—'}</td>
                    <td className="px-3 py-2">
                      <AdminPill tone={member.email_verified ? 'success' : 'warning'}>{member.email_verified ? 'Confirmed' : 'Pending'}</AdminPill>
                    </td>
                    <td className="px-3 py-2"><CleanPill value={verifications.get(member.id)} /></td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{formatDateTime(member.created_at)}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => copyId(member)}
                          className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-foreground hover:bg-muted"
                          title="Copy member id"
                        >
                          {copiedId === member.id ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedId === member.id ? 'Copied' : 'Copy'}
                        </button>
                        <Link to="/admin/users" className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-primary hover:bg-muted">
                          <Contact className="h-3.5 w-3.5" /> Profile
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      <AdminCard title="Verification review" description="Open the KYC queue to approve or reject pending identity checks.">
        <Link to="/admin/verification" className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
          <ShieldCheck className="h-4 w-4" /> Go to ID Verification
        </Link>
      </AdminCard>
    </div>
  )
}
