import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  resolveAiProvider,
  providerHeaders,
  composeBio,
  DEFAULT_AI_MODEL,
  MAX_BIO_LENGTH,
} from '../supabase/functions/_shared/ai-provider.js'

// ---- Provider resolution: no proprietary key required ---------------------

test('resolveAiProvider needs no secret and defaults to the built-in generator', () => {
  const ai = resolveAiProvider({})
  assert.equal(ai.remote, false)
  assert.equal(ai.baseUrl, '')
  assert.equal(ai.key, '')
  assert.equal(ai.model, DEFAULT_AI_MODEL)
})

test('resolveAiProvider opts in to a self-hosted open-source server with an optional key', () => {
  const ai = resolveAiProvider({
    AI_API_URL: 'http://localhost:11434/v1/',
    AI_API_KEY: 'local-key',
    AI_MODEL: 'mistral',
  })
  assert.equal(ai.remote, true)
  assert.equal(ai.baseUrl, 'http://localhost:11434/v1')
  assert.equal(ai.key, 'local-key')
  assert.equal(ai.model, 'mistral')

  const keyless = resolveAiProvider({ AI_API_URL: 'http://localhost:8000/v1' })
  assert.equal(keyless.remote, true)
  assert.equal(keyless.key, '')
})

test('providerHeaders only send Authorization when a key is present', () => {
  assert.deepEqual(providerHeaders({ key: '' }), { 'Content-Type': 'application/json' })
  assert.equal(providerHeaders({ key: 'abc' }).Authorization, 'Bearer abc')
})

// ---- Built-in bio generator ----------------------------------------------

test('composeBio writes a first-person bio from interests within the length budget', () => {
  const bio = composeBio({ name: 'Ada Lovelace', interests: ['mathematics', 'music'] })
  assert.match(bio, /I'm into mathematics and music\./)
  assert.ok(bio.length <= MAX_BIO_LENGTH)
  assert.equal(bio.includes('#'), false)
})

test('composeBio joins three or more interests naturally and keeps the draft', () => {
  const bio = composeBio({ interests: ['hiking', 'coffee', 'photography'] })
  assert.match(bio, /hiking, coffee and photography/)
  const withDraft = composeBio({ draft: 'I build small robots on weekends' })
  assert.match(withDraft, /I build small robots on weekends\./)
})

test('composeBio is deterministic and never exceeds the length budget', () => {
  const input = { name: 'Sam', interests: Array.from({ length: 6 }, (_, i) => `interest number ${i}`), draft: 'A short line about me' }
  const first = composeBio(input)
  assert.equal(composeBio(input), first)
  assert.ok(first.length <= MAX_BIO_LENGTH)
})

// ---- Regression guard: the functions no longer require AI secrets ----------

const FUNCTION_SOURCES = {
  'generate-bio': fs.readFileSync(new URL('../supabase/functions/generate-bio/index.ts', import.meta.url), 'utf8'),
}

test('AI functions use the open-source provider and have no "not configured" failure', () => {
  for (const [name, source] of Object.entries(FUNCTION_SOURCES)) {
    assert.match(source, /\.\.\/_shared\/ai-provider\.js/, `${name} must import the open-source provider`)
    assert.equal(/is not configured/i.test(source), false, `${name} must not fail on a missing secret`)
    assert.equal(/AI_API_KEY|AI_API_URL/.test(source), false, `${name} must read provider config only through the shared module`)
  }
})
