import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  stampBuildGradle,
  stampEnvFile,
  stampPackageJson,
  stampPackageLock,
  stampVersion,
} from '../scripts/stamp-version.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

// ---- Transforms ------------------------------------------------------------

test('stampPackageJson rewrites only the root version', () => {
  const source = '{\n  "name": "app",\n  "version": "1.2.0",\n  "dependencies": {}\n}\n'
  const next = stampPackageJson(source, '1.3.0')
  assert.match(next, /"version": "1\.3\.0"/)
  assert.doesNotMatch(next, /1\.2\.0/)
})

test('stampPackageLock touches the two root versions but not dependency versions', () => {
  const source = [
    '{',
    '  "name": "app",',
    '  "version": "1.2.0",',
    '  "lockfileVersion": 3,',
    '  "packages": {',
    '    "": {',
    '      "name": "app",',
    '      "version": "1.2.0",',
    '      "dependencies": { "react": "^19.0.0" }',
    '    },',
    '    "node_modules/react": {',
    '      "version": "19.0.0"',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')
  const next = stampPackageLock(source, '1.3.0')
  assert.equal((next.match(/"version": "1\.3\.0"/g) || []).length, 2)
  assert.match(next, /"version": "19\.0\.0"/, 'dependency versions must be left alone')
})

test('stampEnvFile updates an existing key and appends a missing one', () => {
  assert.equal(
    stampEnvFile('VITE_SUPABASE_URL=x\nVITE_APP_VERSION=1.2.0\n', '1.3.0'),
    'VITE_SUPABASE_URL=x\nVITE_APP_VERSION=1.3.0\n',
  )
  assert.equal(stampEnvFile('VITE_SUPABASE_URL=x\n', '1.3.0'), 'VITE_SUPABASE_URL=x\nVITE_APP_VERSION=1.3.0\n')
})

test('stampBuildGradle rewrites the versionName and versionCode defaults', () => {
  const source = [
    "def appVersionCode = (System.getenv('ANDROID_VERSION_CODE')",
    "        ?: project.findProperty('versionCode')",
    "        ?: '3').toString().toInteger()",
    "def appVersionName = (System.getenv('ANDROID_VERSION_NAME')",
    "        ?: project.findProperty('versionName')",
    "        ?: '1.2.0').toString()",
    '',
  ].join('\n')
  const next = stampBuildGradle(source, '1.3.0', '42')
  assert.match(next, /\?: '42'\)\.toString\(\)\.toInteger\(\)/)
  assert.match(next, /\?: '1\.3\.0'\)\.toString\(\)$/m)
  // The env -> property lookup order is untouched.
  assert.match(next, /System\.getenv\('ANDROID_VERSION_CODE'\)/)
})

// ---- Integration -----------------------------------------------------------

function makeFixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-version-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const [rel, contents] of Object.entries(files)) {
    const full = path.join(dir, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, contents)
  }
  return dir
}

test('stampVersion updates every surface and is idempotent', (t) => {
  const dir = makeFixture(t, {
    'package.json': '{\n  "version": "1.2.0"\n}\n',
    'package-lock.json': '{\n  "version": "1.2.0",\n  "packages": {\n    "": {\n      "version": "1.2.0"\n    }\n  }\n}\n',
    '.env.production': 'VITE_APP_VERSION=1.2.0\n',
    '.env.production.local': 'VITE_APP_VERSION=1.2.0\n',
    'android/app/build.gradle': "        ?: '3').toString().toInteger()\n        ?: '1.2.0').toString()\n",
  })

  const changed = stampVersion({ root: dir, version: '1.3.0', versionCode: '77' })
  assert.deepEqual(changed.sort(), [
    '.env.production',
    '.env.production.local',
    'android/app/build.gradle',
    'package-lock.json',
    'package.json',
  ])
  assert.match(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), /1\.3\.0/)
  assert.match(fs.readFileSync(path.join(dir, 'android/app/build.gradle'), 'utf8'), /\?: '77'\)/)
  assert.match(fs.readFileSync(path.join(dir, 'android/app/build.gradle'), 'utf8'), /\?: '1\.3\.0'\)/)

  // A second run finds nothing to do.
  assert.deepEqual(stampVersion({ root: dir, version: '1.3.0', versionCode: '77' }), [])
})

test('stampVersion rejects a malformed version or versionCode', (t) => {
  const dir = makeFixture(t, { 'package.json': '{\n  "version": "1.2.0"\n}\n' })
  assert.throws(() => stampVersion({ root: dir, version: 'nightly' }), /semantic version/)
  assert.throws(() => stampVersion({ root: dir, version: '1.2.1', versionCode: 'abc' }), /versionCode/)
})

// ---- Workflow wiring -------------------------------------------------------

test('the release workflow stamps the version, commits the bump to its own branch and opens the PR', () => {
  const workflow = read('.github/workflows/release-apk.yml')
  assert.match(workflow, /node scripts\/stamp-version\.mjs "\$VERSION_NAME" "\$VERSION_CODE"/)
  assert.match(workflow, /name: Commit the version bump/)
  assert.match(workflow, /if: steps\.version\.outputs\.publish == 'true'/)
  assert.match(workflow, /git add package\.json package-lock\.json android\/app\/build\.gradle/)
  // The bump goes to a per-version release branch, never the default branch.
  assert.match(workflow, /branch="release\/app-v\$\{VERSION_NAME\}"/)
  assert.match(workflow, /git push origin "HEAD:refs\/heads\/\$\{branch\}"/)
  // The pull request is opened from that branch, which needs the extra scope.
  assert.match(workflow, /pull-requests: write/)
  assert.match(workflow, /gh pr create/)
  assert.match(workflow, /--base "\$\{DEFAULT_BRANCH\}"/)
  assert.match(workflow, /--head "\$\{branch\}"/)
})

test('the release workflow only injects the Supabase values when they are set', () => {
  const workflow = read('.github/workflows/release-apk.yml')
  // An undefined repository Actions variable expands to an empty string, and
  // Vite's loadEnv lets an empty process variable shadow the committed `.env`,
  // so a job-level `env:` entry would publish an APK with no Supabase project.
  assert.doesNotMatch(workflow, /^\s*VITE_SUPABASE_URL: \$\{\{/m)
  assert.doesNotMatch(workflow, /^\s*VITE_SUPABASE_ANON_KEY: \$\{\{/m)
  assert.match(workflow, /if \[ -n "\$REPO_SUPABASE_URL" \] && \[ -n "\$REPO_SUPABASE_ANON_KEY" \]/)
  assert.match(workflow, /echo "VITE_SUPABASE_URL=\$REPO_SUPABASE_URL" >> "\$GITHUB_ENV"/)
  assert.match(workflow, /echo "VITE_SUPABASE_ANON_KEY=\$REPO_SUPABASE_ANON_KEY" >> "\$GITHUB_ENV"/)
})
