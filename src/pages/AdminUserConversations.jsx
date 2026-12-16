import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ChevronDown, ChevronRight, MessageSquare, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { appwriteData, isAppwriteAuthEnabled } from '../lib/appwrite'
import {
  AdminCard,
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminPill,
  formatDateTime,
  formatRelative,
} from '../components/admin/AdminUI'
import { AdminPageSkeleton } from '../components/LoadingExperience'
import { useLoadingPresentation } from '../hooks/useLoadingPresentation'

// Media/reaction rows carry no readable body, so the history shows a label.
const TYPE_LABELS = {
  image: 'Photo',
  video: 'Video',
  voice: 'Voice message',
  sticker: 'Sticker',
  document: 'Document',
  file: 'Attachment',
  call: 'Call',
  reaction: 'Reaction',
  receipt: 'Read receipt',
}

// E2EE bodies arrive as the versioned envelope; an administrator cannot decrypt
// them, so they read as a placeholder rather than a wall of base64.
function isEncryptedEnvelope(text) {
  return String(text || '').trim().startsWith('{"alg"')
}

function previewText(text) {
  const value = String(text || '').trim()
  if (!value) return 'No messages yet'
  if (isEncryptedEnvelope(value)) return 'Encrypted message'
  return value
}

function describeMessage(message) {
  if (message.message_type && message.message_type !== 'text') {
    return TYPE_LABELS[message.message_type] || `(${message.message_type})`
  }
  const value = String(message.content || '').trim()
  if (isEncryptedEnvelope(value)) return 'Encrypted message'
  return value || '—'
}

function recipientList(conversation) {
  const ids = conversation.recipient_ids || []
  const names = conversation.recipient_names || []
  if (!ids.length) return []
  return ids.map((id, index) => ({ id, name: names[index] || id }))
}

/**
 * One row of `public.admin_member_conversations(_user_id uuid)`, mirroring the
 * `returns table(...)` definition in docs/supabase-schema.sql.
 *
 * @typedef {Object} AdminMemberConversation
 * @property {string} chat_id
 * @property {string | null} title
 * @property {string | null} chat_type
 * @property {string} created_at
 * @property {string[]} recipient_ids
 * @property {string[]} recipient_names
 * @property {number} message_count
 * @property {string | null} last_message_at
 * @property {string | null} last_preview
 */

/**
 * One row of `public.admin_chat_messages(_chat_id uuid)`, mirroring the
 * `returns table(...)` definition in docs/supabase-schema.sql.
 *
 * @typedef {Object} AdminChatMessage
 * @property {string} message_id
 * @property {string} [sender_id]
 * @property {string} [sender_member_id]
 * @property {string} [sender_name]
 * @property {string} [message_type]
 * @property {string} [content]
 * @property {string} created_at
 */

/**
 * @typedef {Object} AdminChatHistory
 * @property {boolean} loading
 * @property {string} error
 * @property {AdminChatMessage[]} items
 */

// PostgREST answers a call to a function it has not indexed with PGRST202
// ("Could not find the function … in the schema cache"). The helpers exist in
// docs/supabase-schema.sql, so this is almost always a database whose schema
// cache has not caught up — either the migration has not been applied yet or
// PostgREST is still serving a pre-migration schema. Detecting the code lets the
// page explain itself (and how to fix it) instead of dumping the raw PostgREST
// text, and keeps a stale cache from looking like a bug in the view.
function isSchemaCacheError(error) {
  const code = String(error?.code || '')
  if (code === 'PGRST202' || code === 'PGRST205') return true
  return /schema cache/i.test(String(error?.message || ''))
}

function adminLoadErrorMessage(error, label) {
  if (isSchemaCacheError(error)) {
    return `${label} is not available yet. An administrator must apply the latest Supabase schema (docs/supabase-schema.sql), which installs the admin conversation helpers and reloads the PostgREST schema cache.`
  }
  return error?.message || `Could not load ${label}.`
}

// A member's conversation history. Reached by clicking a row in the Active users
// list. The data comes from admin-only server helpers (they read chats directly
// because the base-table RLS deliberately hides another member's threads), so
// this page never widens what an ordinary account can see.
export default function AdminUserConversations() {
  const { userId } = useParams()
  const [member, setMember] = useState(null)
  const [conversations, setConversations] = useState(/** @type {AdminMemberConversation[]} */ ([]))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const loadingPresentation = useLoadingPresentation(loading)
  const [expanded, setExpanded] = useState(() => new Set())
  const [histories, setHistories] = useState(/** @type {Record<string, AdminChatHistory>} */ ({}))

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      if (isAppwriteAuthEnabled()) {
        const { member: row, conversations: rows } = await appwriteData('admin.conversations.list', { userId })
        setMember(row || null)
        setConversations(rows || [])
      } else {
        if (!supabase) throw new Error('The database is not configured.')
        const [{ data: row, error: memberError }, { data: rows, error: listError }] = await Promise.all([
          supabase.from('members').select('id, member_id, full_name, email, created_at').eq('id', userId).maybeSingle(),
          supabase.rpc('admin_member_conversations', { _user_id: userId }),
        ])
        if (memberError) throw memberError
        if (listError) throw new Error(adminLoadErrorMessage(listError, 'The conversations list'))
        setMember(row || null)
        setConversations(rows || [])
      }
    } catch (loadError) {
      setError(loadError?.message || 'Failed to load this member’s conversations.')
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  if (loadingPresentation.visible) {
    return <AdminPageSkeleton exiting={loadingPresentation.exiting} />
  }

  // The full history is fetched the first time an entry is expanded and then
  // kept, so re-opening a conversation is instant and never re-queries.
  const toggle = async (chatId) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(chatId)) next.delete(chatId)
      else next.add(chatId)
      return next
    })
    if (histories[chatId]) return
    setHistories((current) => ({ ...current, [chatId]: { loading: true, error: '', items: [] } }))
    try {
      const items = isAppwriteAuthEnabled()
        ? (await appwriteData('admin.chat.messages', { chatId })).messages || []
        : await (async () => {
          const { data, error: historyError } = await supabase.rpc('admin_chat_messages', { _chat_id: chatId })
          if (historyError) throw new Error(adminLoadErrorMessage(historyError, 'This conversation’s history'))
          return data || []
        })()
      setHistories((current) => ({ ...current, [chatId]: { loading: false, error: '', items } }))
    } catch (historyError) {
      setHistories((current) => ({
        ...current,
        [chatId]: { loading: false, error: historyError?.message || 'Could not load this conversation.', items: [] },
      }))
    }
  }

  const displayName = member?.full_name || member?.member_id || 'Member'

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title={loading ? 'Conversations' : `${displayName} · conversations`}
        description={
          member
            ? `Every conversation #${member.member_id} started, newest first, with its recipients and last message. Expand an entry to read the full history.`
            : 'Every conversation this member started, newest first, with its recipients and last message.'
        }
        actions={
          <Link
            to="/admin/users"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3.5 py-2 text-sm font-medium text-foreground transition hover:bg-muted"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to users
          </Link>
        }
      />

      {member && (
        <p className="break-words text-sm text-muted-foreground">
          #{member.member_id} · {member.email || 'no email on file'} · joined {formatDateTime(member.created_at)}
        </p>
      )}

      {error && <AdminNotice tone="danger" role="alert">{error}</AdminNotice>}

      {loading ? (
        <AdminCard>
          <p className="text-sm text-muted-foreground">Loading conversations…</p>
        </AdminCard>
      ) : conversations.length === 0 ? (
        <AdminCard title="Conversations">
          <AdminEmptyState>This member has not started any conversations.</AdminEmptyState>
        </AdminCard>
      ) : (
        <ul className="space-y-4">
          {conversations.map((conversation) => {
            const isOpen = expanded.has(conversation.chat_id)
            const history = histories[conversation.chat_id]
            const recipients = recipientList(conversation)
            return (
              <li key={conversation.chat_id}>
                <AdminCard
                  title={conversation.title || 'Direct conversation'}
                  description={`Started ${formatDateTime(conversation.created_at)}`}
                  actions={
                    <>
                      <AdminPill tone="info">{conversation.chat_type || 'private'}</AdminPill>
                      <AdminPill tone="neutral">{formatRelative(conversation.created_at)}</AdminPill>
                    </>
                  }
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        Recipients
                      </span>
                      {recipients.length === 0 ? (
                        <span className="text-muted-foreground">No other members</span>
                      ) : (
                        recipients.map((recipient) => (
                          <span key={recipient.id} className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">
                            {recipient.name} <span className="text-muted-foreground">#{recipient.id}</span>
                          </span>
                        ))
                      )}
                    </div>

                    <p className="line-clamp-2 break-words text-sm text-foreground">{previewText(conversation.last_preview)}</p>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                      <p className="text-xs text-muted-foreground">
                        {conversation.message_count || 0} message{conversation.message_count === 1 ? '' : 's'}
                        {conversation.last_message_at ? ` · last activity ${formatRelative(conversation.last_message_at)}` : ''}
                      </p>
                      <button
                        type="button"
                        onClick={() => toggle(conversation.chat_id)}
                        aria-expanded={isOpen}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-sm font-medium text-foreground transition hover:bg-muted"
                      >
                        {isOpen ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
                        {isOpen ? 'Hide conversation' : 'Show conversation'}
                      </button>
                    </div>

                    {isOpen && (
                      <div className="rounded-xl border border-border bg-muted/40 p-3">
                        {history?.loading ? (
                          <p className="text-sm text-muted-foreground">Loading history…</p>
                        ) : history?.error ? (
                          <AdminNotice tone="danger" role="alert">{history.error}</AdminNotice>
                        ) : !history?.items?.length ? (
                          <p className="text-sm text-muted-foreground">No messages in this conversation.</p>
                        ) : (
                          <ol className="space-y-2">
                            {history.items.map((message) => (
                              <li key={message.message_id} className="flex items-start gap-3 text-sm">
                                <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                                <div className="min-w-0 flex-1">
                                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                                    <span className="font-semibold text-foreground">{message.sender_name || 'Member'}</span>
                                    {message.sender_member_id && <span>#{message.sender_member_id}</span>}
                                    <span title={formatDateTime(message.created_at)}>{formatRelative(message.created_at)}</span>
                                  </p>
                                  <p className="mt-0.5 break-words text-foreground">{describeMessage(message)}</p>
                                </div>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    )}
                  </div>
                </AdminCard>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
