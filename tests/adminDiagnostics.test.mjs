import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBrowserConfigChecks } from '../src/lib/adminDiagnostics.js'

test('default Supabase diagnostics do not report optional Appwrite keys as missing', () => {
  const checks = buildBrowserConfigChecks({
    VITE_SUPABASE_URL: 'https://project.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'public-key',
  })

  assert.deepEqual(checks.map(({ key }) => key), [
    'VITE_SUPABASE_URL',
    'VITE_SUPABASE_ANON_KEY',
  ])
})
