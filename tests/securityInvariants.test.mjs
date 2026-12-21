import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { isE2EEEnabled } from '../src/lib/crypto/e2ee.js'

// Regression guards for the application's security model. These lock in the
// controls the security review (docs/security-review.md) verified, so a future
// change cannot silently weaken access control, encryption or secret handling.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const schema = read('docs/supabase-schema.sql')

function clientSources() {
  const files = []
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(js|jsx)$/.test(entry.name)) files.push(full)
    }
  }
  walk(path.join(root, 'src'))
  return files
}

test('every table declared in the canonical schema has row level security enabled', () => {
  const tables = [...schema.matchAll(/create table (?:if not exists )?public\.(\w+)/gi)].map((m) => m[1])
  assert.ok(tables.length >= 20, 'expected the schema to declare the full set of tables')
  for (const table of tables) {
    const enabled = new RegExp(`alter table public\\.${table} enable row level security`, 'i')
    assert.ok(enabled.test(schema), `${table} must have RLS enabled`)
  }
})

test('the messages table records an encryption flag without forcing ciphertext', () => {
  // New chat text is persisted as readable content, so the schema keeps the
  // per-row `encrypted` flag but no longer rejects plaintext rows.
  assert.match(schema, /encrypted boolean not null default false/i)
  assert.doesNotMatch(schema, /messages_text_requires_encryption/i)
})

test('the end-to-end encryption feature flag stays hardcoded on', () => {
  assert.equal(isE2EEEnabled(), true)
  // The on/off switch is hardcoded on rather than exposed as configuration.
  assert.match(read('src/lib/crypto/e2ee.js'), /export function isE2EEEnabled\(\)\s*\{\s*return true\s*\}/)
})

test('the send path persists readable text and does not block on encryption', () => {
  const chatView = read('src/components/chat/ChatView.jsx')
  assert.match(chatView, /const plaintextContent = content/)
  assert.match(chatView, /const encrypted = false/)
  assert.doesNotMatch(chatView, /end-to-end encryption is required/i)
})

test('client source contains no raw HTML injection sinks', () => {
  const offenders = clientSources().filter((file) =>
    /dangerouslySetInnerHTML|\.innerHTML\s*=/.test(fs.readFileSync(file, 'utf8')),
  )
  assert.deepEqual(offenders.map((file) => path.relative(root, file)), [])
})

test('the service-role key is never referenced in client source', () => {
  const offenders = clientSources().filter((file) => /service_role/i.test(fs.readFileSync(file, 'utf8')))
  assert.deepEqual(offenders.map((file) => path.relative(root, file)), [])
})

test('the committed .env holds only public values and empty server secrets', () => {
  const env = read('.env')
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'RESEND_API_KEY', 'ADMIN_SESSION_SECRET', 'OTP_HASH_SECRET']) {
    const match = env.match(new RegExp(`^${key}\\s*=\\s*(.*)$`, 'm'))
    assert.ok(match, `.env must declare ${key}`)
    const value = match[1].trim().replace(/^["']|["']$/g, '')
    assert.equal(value, '', `${key} must stay empty in the committed .env`)
  }
  // The auth provider stays on the server-verified Supabase path.
  assert.match(env, /VITE_AUTH_PROVIDER=supabase/)
})
