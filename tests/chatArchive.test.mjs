import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Browser shims: persistence.js persists through window.localStorage and
// announces updates with window events, so the archive/restore workflow runs
// unmodified against the same module the app ships.
const store = new Map()
const events = []

globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)) },
  removeItem: (key) => { store.delete(key) },
  clear: () => store.clear(),
}
globalThis.window = {
  localStorage: globalThis.localStorage,
  dispatchEvent: (event) => { events.push(event); return true },
  addEventListener: () => {},
  removeEventListener: () => {},
}
if (typeof globalThis.CustomEvent === 'undefined') {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init) { this.type = type; this.detail = init?.detail }
  }
}

const {
  ARCHIVE_SORTS,
  DEFAULT_ARCHIVE_SORT,
  isArchived,
  splitByArchive,
  archivedChatCount,
  filterArchivedChats,
  sortArchivedChats,
} = await import('../src/lib/chatArchive.js')
const { archiveChat, restoreChat } = await import('../src/lib/persistence.js')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CHAT_KEY = 'nexus-chat-state-v1'
const ME = 'user-1'
const PEER = 'peer-1'

function chat(overrides = {}) {
  return {
    id: 'chat-1',
    title: 'Shared title',
    type: 'private',
    encrypted: false,
    owner_id: ME,
    participant_ids: [ME, PEER],
    participant_names: { [ME]: 'Me', [PEER]: 'Ada Lovelace' },
    messages: [],
    archived: false,
    archived_at: null,
    last_message: null,
    last_message_time: null,
    unread_count: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function seed(chats) {
  store.clear()
  events.length = 0
  store.set(CHAT_KEY, JSON.stringify(chats))
}

function readStored() {
  return JSON.parse(store.get(CHAT_KEY))
}

// ---- helpers ---------------------------------------------------------------

test('splitByArchive keeps the active chats and the archive apart, preserving order', () => {
  const list = [
    chat({ id: 'a' }),
    chat({ id: 'b', archived: true }),
    chat({ id: 'c' }),
    chat({ id: 'd', archived: true }),
  ]

  const { active, archived } = splitByArchive(list)

  assert.deepEqual(active.map((chat) => chat.id), ['a', 'c'])
  assert.deepEqual(archived.map((chat) => chat.id), ['b', 'd'])
  assert.equal(isArchived(list[1]), true)
  assert.equal(isArchived(list[0]), false)
})

test('splitByArchive tolerates a missing or malformed list', () => {
  assert.deepEqual(splitByArchive(undefined), { active: [], archived: [] })
  assert.deepEqual(splitByArchive(null), { active: [], archived: [] })
  assert.equal(archivedChatCount(undefined), 0)
})

test('archivedChatCount counts only the archived conversations', () => {
  const list = [chat({ id: 'a' }), chat({ id: 'b', archived: true }), chat({ id: 'c', archived: true })]
  assert.equal(archivedChatCount(list), 2)
})

test('search matches the viewer-facing name, the title, and the participant names', () => {
  const list = [
    chat({ id: 'a', title: 'Design sync', participant_names: { [ME]: 'Me', [PEER]: 'Ada Lovelace' } }),
    chat({ id: 'b', title: 'Budget review', participant_names: { [ME]: 'Me', [PEER]: 'Grace Hopper' } }),
  ]

  // A 1:1 chat is named from the viewer's perspective, so the peer's name is
  // searchable even though it only lives in the participant_names map.
  assert.deepEqual(filterArchivedChats(list, 'ada', ME).map((chat) => chat.id), ['a'])
  assert.deepEqual(filterArchivedChats(list, 'budget', ME).map((chat) => chat.id), ['b'])
  assert.deepEqual(filterArchivedChats(list, 'grace', ME).map((chat) => chat.id), ['b'])
})

test('search is case-insensitive and a blank query returns a copy of the list', () => {
  const list = [chat({ id: 'a', title: 'Design Sync' })]

  assert.deepEqual(filterArchivedChats(list, 'DESIGN', ME).map((chat) => chat.id), ['a'])

  const blank = filterArchivedChats(list, '   ', ME)
  assert.deepEqual(blank.map((chat) => chat.id), ['a'])
  // A copy, so callers can sort the result without disturbing the source.
  assert.notEqual(blank, list)
})

test('search never touches encrypted message bodies', () => {
  const list = [chat({
    id: 'a',
    title: 'Catch up',
    messages: [{ id: 'm1', content: 'BASE64CIPHERTEXTNOISE', type: 'text', encrypted: true }],
  })]

  assert.deepEqual(filterArchivedChats(list, 'base64', ME), [])
})

test('date sorts order by the most recent activity and never mutate the input', () => {
  const list = [
    chat({ id: 'old', last_message_time: '2026-02-01T00:00:00.000Z' }),
    chat({ id: 'new', last_message_time: '2026-03-01T00:00:00.000Z' }),
    chat({ id: 'mid', last_message_time: '2026-02-15T00:00:00.000Z' }),
  ]
  const snapshot = list.map((chat) => chat.id)

  assert.deepEqual(sortArchivedChats(list, 'date-desc', ME).map((chat) => chat.id), ['new', 'mid', 'old'])
  assert.deepEqual(sortArchivedChats(list, 'date-asc', ME).map((chat) => chat.id), ['old', 'mid', 'new'])
  // The caller's array is untouched.
  assert.deepEqual(list.map((chat) => chat.id), snapshot)
})

test('a chat with no message history falls back to its archive or creation time', () => {
  const list = [
    chat({ id: 'by-create', last_message_time: null, archived_at: null, created_at: '2026-01-01T00:00:00.000Z' }),
    chat({ id: 'by-archive', last_message_time: null, archived_at: '2026-04-01T00:00:00.000Z' }),
  ]

  assert.deepEqual(sortArchivedChats(list, 'date-desc', ME).map((chat) => chat.id), ['by-archive', 'by-create'])
})

test('participant and topic sorts are alphabetical with a stable secondary key', () => {
  const list = [
    chat({ id: 'c', title: 'Beta', participant_names: { [ME]: 'Me', [PEER]: 'Zoe' } }),
    chat({ id: 'a', title: 'Alpha', participant_names: { [ME]: 'Me', [PEER]: 'Ada' } }),
    chat({ id: 'b', title: 'Gamma', participant_names: { [ME]: 'Me', [PEER]: 'Ada' } }),
  ]

  assert.deepEqual(sortArchivedChats(list, 'participant', ME).map((chat) => chat.id), ['a', 'b', 'c'])
  assert.deepEqual(sortArchivedChats(list, 'topic', ME).map((chat) => chat.id), ['a', 'c', 'b'])
})

test('the default sort is newest activity and every offered sort is declared', () => {
  assert.equal(DEFAULT_ARCHIVE_SORT, 'date-desc')
  assert.deepEqual(ARCHIVE_SORTS.map((sort) => sort.id), ['date-desc', 'date-asc', 'participant', 'topic'])
})

// ---- persistence data layer ------------------------------------------------

test('archiveChat records the viewer\u2019s archive locally and announces the change', async () => {
  seed([chat({ id: 'chat-9' })])

  await archiveChat('chat-9', ME)

  const [stored] = readStored()
  assert.equal(stored.archived, true)
  assert.ok(stored.archived_at, 'expected an archive timestamp for date sorting')
  assert.equal(events.filter((event) => event.type === 'nexus-chat:updated').length, 1)
})

test('restoreChat clears the archive flag locally and announces the change', async () => {
  seed([chat({ id: 'chat-9', archived: true, archived_at: '2026-02-01T00:00:00.000Z' })])

  await restoreChat('chat-9', ME)

  const [stored] = readStored()
  assert.equal(stored.archived, false)
  assert.equal(stored.archived_at, null)
  assert.equal(events.filter((event) => event.type === 'nexus-chat:updated').length, 1)
})

test('archiving and restoring require a signed-in viewer', async () => {
  seed([chat({ id: 'chat-9' })])

  await assert.rejects(archiveChat('chat-9'), /Sign in/)
  await assert.rejects(restoreChat('chat-9'), /Sign in/)
})

test('archiving without an id is rejected before any write', async () => {
  seed([chat({ id: 'chat-9' })])

  await assert.rejects(archiveChat('', ME), /cannot be archived/)
  await assert.rejects(restoreChat('', ME), /cannot be restored/)
})

// ---- schema and access control ---------------------------------------------

test('the chat_archives table, its index, and its RLS are declared in the migration and canonical schema', () => {
  const migrationsDir = path.join(root, 'supabase', 'migrations')
  const archiveMigration = fs.readdirSync(migrationsDir).find((file) => file.endsWith('_chat_archives.sql'))
  assert.ok(archiveMigration, 'expected a migration that creates chat_archives')

  const schema = fs.readFileSync(path.join(root, 'docs', 'supabase-schema.sql'), 'utf8')
  const migration = fs.readFileSync(path.join(migrationsDir, archiveMigration), 'utf8')

  for (const sql of [schema, migration]) {
    // Per-user archive rows keyed by (profile, chat), cascading with the chat so
    // no orphaned archive survives a deleted conversation.
    assert.match(sql, /create table if not exists public\.chat_archives/i)
    assert.match(sql, /profile_id uuid not null/i)
    assert.match(sql, /chat_id uuid not null references public\.chats\(id\) on delete cascade/i)
    assert.match(sql, /archived_at timestamptz not null default now\(\)/i)
    assert.match(sql, /primary key \(profile_id, chat_id\)/i)
    assert.match(sql, /create index if not exists idx_chat_archives_profile/i)
    assert.match(sql, /alter table public\.chat_archives enable row level security/i)
    // Access control: a viewer may only read or change their own archive rows.
    assert.match(sql, /create policy "Own archives" on public\.chat_archives/i)
    assert.match(sql, /using \(profile_id = auth\.uid\(\)\) with check \(profile_id = auth\.uid\(\)\)/i)
  }
})
