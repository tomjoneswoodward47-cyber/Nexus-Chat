import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const runner = fs.readFileSync(path.join(root, 'scripts', 'deploy-production.ps1'), 'utf8')

test('production runner uses Vercel env remotely and never syncs local credentials', () => {
  assert.match(runner, /vercelIgnore -notmatch/)
  assert.match(runner, /'deploy', '--prod'/)
  assert.doesNotMatch(runner, /\.env\.local|SUPABASE_DB_URL|vercel:env:sync|docs[\\/]+supabase-schema\.sql/)
})

test('existing database migrations are remote, versioned, reviewed, and opt-in', () => {
  assert.match(runner, /\[switch\]\$ApplyMigrations/)
  assert.match(runner, /--remote=\$SupabaseProjectRef/)
  assert.match(runner, /--skip-vault/)
  assert.match(runner, /--dry-run/)
  assert.match(runner, /--yes/)
  assert.match(runner, /BACKUP READY/)
  assert.match(runner, /APPLY MIGRATIONS TO \$SupabaseProjectRef/)

  const dryRun = runner.indexOf("@('--dry-run')")
  const approval = runner.indexOf('APPLY MIGRATIONS TO $SupabaseProjectRef')
  const apply = runner.indexOf("@('--yes')")
  const deploy = runner.indexOf("@('deploy', '--prod')")
  assert.ok(dryRun >= 0 && approval > dryRun && apply > approval && deploy > apply)
})
