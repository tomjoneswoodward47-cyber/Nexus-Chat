import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { emojiCatalog } from '../src/lib/emoji.js'

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261017040000_social_feed.sql', import.meta.url),
  'utf8',
)
const schema = fs.readFileSync(new URL('../docs/supabase-schema.sql', import.meta.url), 'utf8')
const sources = [migration, schema]

const reactionMigration = fs.readFileSync(
  new URL('../supabase/migrations/20261205000000_feed_reaction_emoji_consistency.sql', import.meta.url),
  'utf8',
)

// Extracts the reaction list declared inside public.is_feed_reaction(...). The
// array literal holds single-quoted emoji with no embedded quotes or brackets,
// so odd-indexed splits on the quote character are exactly the emoji values.
function allowedReactions(sql) {
  const fnStart = sql.indexOf('is_feed_reaction')
  const arrayStart = sql.indexOf('array[', fnStart)
  const arrayEnd = sql.indexOf(']', arrayStart)
  assert.ok(arrayStart > -1 && arrayEnd > arrayStart, 'expected an array[...] reaction list')
  return sql.slice(arrayStart + 'array['.length, arrayEnd).split("'").filter((_, index) => index % 2 === 1)
}

test('the canonical schema mirrors the social feed migration', () => {
  assert.match(schema, /-- 20261017040000_social_feed\.sql/)
})

test('the feed has posts, comments and reaction tables', () => {
  for (const sql of sources) {
    assert.match(sql, /create table if not exists public\.feed_posts/i)
    assert.match(sql, /create table if not exists public\.feed_comments/i)
    assert.match(sql, /create table if not exists public\.feed_reactions/i)
    assert.match(sql, /create table if not exists public\.feed_comment_reactions/i)
  }
})

test('comments support threaded nesting and posts support media + admin flag', () => {
  for (const sql of sources) {
    assert.match(sql, /parent_id uuid references public\.feed_comments\(id\) on delete cascade/i)
    assert.match(sql, /media jsonb not null default '\[\]'::jsonb/i)
    assert.match(sql, /is_admin_post boolean not null default false/i)
    assert.match(sql, /status text not null default 'active' check \(status in \('active', 'hidden', 'removed'\)\)/i)
  }
})

test('every feed table has row level security enabled', () => {
  for (const sql of sources) {
    assert.match(sql, /alter table public\.feed_posts enable row level security/i)
    assert.match(sql, /alter table public\.feed_comments enable row level security/i)
    assert.match(sql, /alter table public\.feed_reactions enable row level security/i)
    assert.match(sql, /alter table public\.feed_comment_reactions enable row level security/i)
  }
})

test('authors own their posts and admins can moderate the whole feed', () => {
  for (const sql of sources) {
    assert.match(sql, /"Create own feed posts" on public\.feed_posts for insert to authenticated\s+with check \(author_id = auth\.uid\(\)\)/i)
    assert.match(sql, /"Delete own feed posts" on public\.feed_posts for delete to authenticated\s+using \(author_id = auth\.uid\(\) or public\.has_role\(auth\.uid\(\), 'admin'\)\)/i)
    assert.match(sql, /"Manage own feed comments" on public\.feed_comments for update to authenticated/i)
  }
})

test('each member owns only their own reaction rows', () => {
  for (const sql of sources) {
    assert.match(sql, /"Manage own post reactions" on public\.feed_reactions for all to authenticated\s+using \(user_id = auth\.uid\(\)\) with check \(user_id = auth\.uid\(\)\)/i)
    assert.match(sql, /"Manage own comment reactions" on public\.feed_comment_reactions for all to authenticated\s+using \(user_id = auth\.uid\(\)\) with check \(user_id = auth\.uid\(\)\)/i)
  }
})

test('feed tables are published for realtime updates', () => {
  for (const sql of sources) {
    assert.match(sql, /alter publication supabase_realtime add table public\.feed_posts/i)
    assert.match(sql, /alter publication supabase_realtime add table public\.feed_comments/i)
    assert.match(sql, /alter publication supabase_realtime add table public\.feed_reactions/i)
    assert.match(sql, /alter publication supabase_realtime add table public\.feed_comment_reactions/i)
  }
})

test('the reaction migration repairs stray rows on every affected table', () => {
  // Both reaction tables must be cleaned, so every historical and live post is
  // repaired without any client action.
  assert.match(
    reactionMigration,
    /delete from public\.feed_reactions\s+where not public\.is_feed_reaction\(reaction\)/i,
  )
  assert.match(
    reactionMigration,
    /delete from public\.feed_comment_reactions\s+where not public\.is_feed_reaction\(reaction\)/i,
  )
})

test('the reaction migration enforces the shared set on every future write', () => {
  // The predicate is IMMUTABLE so it is valid inside a CHECK constraint.
  assert.match(
    reactionMigration,
    /create or replace function public\.is_feed_reaction\(p_reaction text\)\s+returns boolean\s+language sql\s+immutable/i,
  )
  // Each constraint is guarded so the migration is idempotent, and covers both
  // reaction tables so no post type is exempt.
  for (const [constraint, table] of [
    ['feed_reactions_reaction_allowed', 'feed_reactions'],
    ['feed_comment_reactions_reaction_allowed', 'feed_comment_reactions'],
  ]) {
    assert.match(reactionMigration, new RegExp(`conname = '${constraint}'`, 'i'))
    assert.match(reactionMigration, new RegExp(`conrelid = 'public\\.${table}'::regclass`, 'i'))
    assert.match(
      reactionMigration,
      new RegExp(
        `alter table public\\.${table}\\s+add constraint ${constraint}\\s+check \\(public\\.is_feed_reaction\\(reaction\\)\\)`,
        'i',
      ),
    )
  }
})

test('the canonical schema mirrors the reaction-consistency migration', () => {
  assert.match(schema, /-- 20261205000000_feed_reaction_emoji_consistency\.sql/)
  assert.match(schema, /create or replace function public\.is_feed_reaction\(p_reaction text\)/i)
  for (const table of ['feed_reactions', 'feed_comment_reactions']) {
    assert.match(schema, new RegExp(`alter table public\\.${table}\\s+add constraint ${table}_reaction_allowed`, 'i'))
  }
})

test('the SQL reaction list matches the shared emoji catalogue', () => {
  // The drift guard: the database list and src/lib/emoji.js can never diverge.
  assert.deepEqual(allowedReactions(reactionMigration), emojiCatalog())
  assert.deepEqual(allowedReactions(schema), emojiCatalog())
})
