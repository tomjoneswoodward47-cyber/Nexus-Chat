import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArchiveBoxIcon, ArrowLeftIcon, MagnifyingGlassIcon, ArrowUturnLeftIcon } from '@heroicons/react/24/solid'
import Avatar from './Avatar'
import ChatButton from './ChatButton'
import { SyncSpinner } from '../SyncIndicator'
import { useAuth } from '../../lib/authContextState'
import { useNow } from '../../lib/useNow'
import { getChats, restoreChat } from '../../lib/persistence'
import { chatListPreview } from '../../lib/chatPreview'
import { formatChatTimestamp } from '../../lib/relativeTime'
import {
  ARCHIVE_SORTS,
  DEFAULT_ARCHIVE_SORT,
  filterArchivedChats,
  sortArchivedChats,
  splitByArchive,
} from '../../lib/chatArchive'

// Dedicated view for archived conversations: browse, search by participant or
// topic, sort by date/participant/topic, open a conversation (full history is
// preserved and decrypted exactly as in the main list), and restore it.
export default function ArchivedPanel() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const now = useNow()
  const [chats, setChats] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(DEFAULT_ARCHIVE_SORT)
  const [restoringId, setRestoringId] = useState('')

  useEffect(() => {
    let disposed = false
    const refresh = async () => {
      try {
        const next = await getChats(user?.id)
        if (disposed) return
        setChats(Array.isArray(next) ? next : [])
        setError('')
      } catch (err) {
        if (!disposed) setError(err?.message || 'Could not load your archived conversations.')
      } finally {
        if (!disposed) setLoading(false)
      }
    }
    void refresh()
    const handleUpdate = () => { void refresh() }
    window.addEventListener('nexus-chat:updated', handleUpdate)
    return () => {
      disposed = true
      window.removeEventListener('nexus-chat:updated', handleUpdate)
    }
  }, [user?.id])

  const archivedChats = useMemo(() => {
    const { archived } = splitByArchive(chats)
    return sortArchivedChats(filterArchivedChats(archived, query, user?.id), sort, user?.id)
  }, [chats, query, sort, user?.id])

  const handleRestore = async (chat) => {
    setRestoringId(String(chat.id))
    setError('')
    setNotice('')
    try {
      await restoreChat(chat.id, user?.id)
      setNotice('Conversation restored to your chat list.')
    } catch (err) {
      setError(err?.message || 'Could not restore this conversation.')
    } finally {
      setRestoringId('')
    }
  }

  return (
    <div className="flex-1 flex flex-col bg-background h-full overflow-hidden">
      <div className="border-b border-border bg-card p-4 sm:p-6">
        <div className="flex items-center gap-3">
          <ChatButton title="Back to chats" onClick={() => navigate('/app')} className="md:hidden p-2">
            <ArrowLeftIcon className="w-5 h-5" />
          </ChatButton>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl sm:text-2xl font-bold text-foreground flex items-center gap-2">
              <ArchiveBoxIcon className="w-6 h-6 text-primary" />
              Archived conversations
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">Conversations you archived. Search, sort, and restore them anytime.</p>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by participant or topic"
              aria-label="Search archived conversations"
              className="w-full pl-10 pr-4 py-2 bg-muted border-none rounded-lg text-foreground focus:ring-2 focus:ring-ring"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="sr-only">Sort archived conversations</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              aria-label="Sort archived conversations"
              className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {ARCHIVE_SORTS.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          </label>
        </div>

        {(error || notice) && (
          <p
            role={error ? 'alert' : 'status'}
            className={`mt-3 rounded-lg border p-3 text-sm ${
              error
                ? 'border-destructive/30 bg-destructive/10 text-destructive'
                : 'border-primary/30 bg-primary/10 text-primary'
            }`}
          >
            {error || notice}
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto" aria-busy={loading || undefined}>
        {loading ? (
          <div className="flex flex-col items-center justify-center py-16">
            <SyncSpinner label="Loading archived conversations" />
            <p className="mt-2 text-sm text-muted-foreground">Loading archived conversations…</p>
          </div>
        ) : archivedChats.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-20 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
              <ArchiveBoxIcon className="w-8 h-8 text-muted-foreground" />
            </div>
            <p className="font-medium text-foreground">{query ? 'No matching conversations' : 'No archived conversations'}</p>
            <p className="mt-1 text-sm text-muted-foreground">{query ? 'Try a different participant or topic.' : 'Conversations you archive will appear here.'}</p>
          </div>
        ) : (
          archivedChats.map((chat) => {
            const preview = chatListPreview(chat, user?.id, now)
            const archivedLabel = chat.archived_at ? formatChatTimestamp(chat.archived_at, now) : ''
            const restoring = restoringId === String(chat.id)
            return (
              <div key={chat.id} className="flex items-center gap-2 border-b border-border px-4 py-3 transition hover:bg-muted/40">
                <button
                  type="button"
                  onClick={() => navigate(`/app/chat/${chat.id}`)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <Avatar src={chat.avatar_url} alt={preview.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="truncate text-sm font-semibold text-foreground">{preview.name}</h3>
                      {archivedLabel && <span className="flex-shrink-0 text-xs text-muted-foreground">{archivedLabel}</span>}
                    </div>
                    <p className="truncate text-sm text-muted-foreground" title={preview.snippet}>
                      {preview.sentByViewer && <span aria-hidden="true">You: </span>}
                      {preview.snippet}
                    </p>
                    {preview.initiatedDay && (
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80">
                        Started {preview.initiatedDay}
                      </p>
                    )}
                  </div>
                </button>
                <ChatButton
                  title={`Restore ${preview.name}`}
                  onClick={() => handleRestore(chat)}
                  disabled={restoring}
                  className="flex-shrink-0 rounded-lg border border-border p-2 disabled:opacity-50"
                >
                  {restoring
                    ? <SyncSpinner className="h-4 w-4" label="Restoring" />
                    : <ArrowUturnLeftIcon className="w-4 h-4" />}
                </ChatButton>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
