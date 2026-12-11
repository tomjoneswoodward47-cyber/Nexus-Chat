// Pure helpers for the archived-conversations view: split conversations into the
// active list and the archive, search the archive, and sort it. Kept free of
// React/Supabase imports so the browser bundle and the Node test runner can both
// load it directly (see lib/chatPreview.js). Message bodies are end-to-end
// encrypted, so search deliberately covers only viewer-visible metadata (the
// participant for a 1:1 chat, the stored title, and the participant names) and
// never the ciphertext.

import { chatDisplayName } from './chatPreview.js'

// The sort options offered by the archived view, in menu order.
export const ARCHIVE_SORTS = [
  { id: 'date-desc', label: 'Newest activity' },
  { id: 'date-asc', label: 'Oldest activity' },
  { id: 'participant', label: 'Participant' },
  { id: 'topic', label: 'Topic' },
]

export const DEFAULT_ARCHIVE_SORT = 'date-desc'

export function isArchived(chat) {
  return Boolean(chat?.archived)
}

// Splits a chat list into the conversations shown on the main list and the ones
// parked in the archive. Order is preserved within each group.
export function splitByArchive(chats) {
  const list = Array.isArray(chats) ? chats : []
  return {
    active: list.filter((chat) => !isArchived(chat)),
    archived: list.filter(isArchived),
  }
}

export function archivedChatCount(chats) {
  return (Array.isArray(chats) ? chats : []).filter(isArchived).length
}

// The conversation's most recent activity: the newest message when one exists,
// otherwise when it was archived or created. Drives the date sorts.
function lastActivity(chat) {
  const value = chat?.last_message_time || chat?.archived_at || chat?.created_at
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? time : 0
}

// Case-insensitive search over the viewer-facing name, the stored title, and the
// participant names. A blank query returns the list unchanged.
export function filterArchivedChats(chats, query, viewerId) {
  const list = Array.isArray(chats) ? chats : []
  const term = String(query || '').trim().toLowerCase()
  if (!term) return list.slice()
  return list.filter((chat) => {
    const haystack = [
      chatDisplayName(chat, viewerId),
      chat?.title,
      ...Object.values(chat?.participant_names || {}),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes(term)
  })
}

// Sorts a copy of the list so the caller's array is never mutated. Participant
// and topic sorts fall back to each other to keep ties stable and readable.
export function sortArchivedChats(chats, sort = DEFAULT_ARCHIVE_SORT, viewerId) {
  const list = Array.isArray(chats) ? chats : []
  const byName = (chat) => chatDisplayName(chat, viewerId).toLowerCase()
  const byTopic = (chat) => String(chat?.title || '').toLowerCase()
  const sorted = list.slice()
  switch (sort) {
    case 'date-asc':
      return sorted.sort((a, b) => lastActivity(a) - lastActivity(b))
    case 'participant':
      return sorted.sort((a, b) => byName(a).localeCompare(byName(b)) || byTopic(a).localeCompare(byTopic(b)))
    case 'topic':
      return sorted.sort((a, b) => byTopic(a).localeCompare(byTopic(b)) || byName(a).localeCompare(byName(b)))
    case 'date-desc':
    default:
      return sorted.sort((a, b) => lastActivity(b) - lastActivity(a))
  }
}
