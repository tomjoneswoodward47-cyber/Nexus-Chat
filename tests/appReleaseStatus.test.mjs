import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  buildAppRelease,
  checkAppRelease,
  compareVersions,
  isNewerVersion,
  nextPatchVersion,
  parseVersion,
  pickNewestTag,
  resolveNextAppVersion,
  resolveReleaseWorkflow,
  updateAppRelease,
} from '../server/admin/releaseStatus.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const github = { token: 'tok', repo: 'owner/repo', workflow: 'deploy-production.yml', ref: 'main' }

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  }
}

// A fake fetch that answers /releases/latest, /tags and workflow dispatches.
// `release === undefined` simulates "no Release published yet" (HTTP 404).
function makeFetch({ release, tags = [], dispatchStatus = 204 } = {}) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    const { pathname } = new URL(url)
    calls.push({ pathname, method: options.method || 'GET', body: options.body })
    if (pathname.endsWith('/releases/latest')) {
      if (release === undefined) return jsonResponse({ message: 'Not Found' }, 404)
      return jsonResponse(release)
    }
    if (pathname.endsWith('/tags')) return jsonResponse(tags)
    if (pathname.includes('/actions/workflows/')) return jsonResponse(undefined, dispatchStatus)
    throw new Error(`Unexpected request: ${pathname}`)
  }
  return { fetchImpl, calls }
}

// ---- Version helpers -------------------------------------------------------

test('parseVersion and compareVersions mirror semver ordering', () => {
  assert.deepEqual(parseVersion('v1.2.3'), { numbers: [1, 2, 3], prerelease: '' })
  assert.deepEqual(parseVersion('2.0.0-rc.1'), { numbers: [2, 0, 0], prerelease: 'rc.1' })
  assert.equal(parseVersion(''), null)

  assert.equal(compareVersions('1.0.0', '1.0.0'), 0)
  assert.equal(compareVersions('1.2.0', '1.10.0'), -1)
  assert.equal(compareVersions('2.0.0', '1.9.9'), 1)
  assert.equal(isNewerVersion('1.0.0', '1.0.0-beta'), true)
  assert.equal(isNewerVersion('1.0.0-beta', '1.0.0'), false)
})

test('pickNewestTag ignores non-version and prerelease tags', () => {
  const newest = pickNewestTag([
    { name: 'v1.0.0' },
    { name: '2.0.0' },
    { name: 'v1.5.0-beta' },
    { name: 'nightly' },
  ])
  assert.deepEqual(newest, { name: '2.0.0', version: '2.0.0' })
  assert.equal(pickNewestTag([]), null)
})

test('resolveReleaseWorkflow defaults to the release workflow and can be overridden', () => {
  assert.equal(resolveReleaseWorkflow({}), 'release-apk.yml')
  assert.equal(resolveReleaseWorkflow({ GITHUB_RELEASE_WORKFLOW: ' custom.yml ' }), 'custom.yml')
})

// ---- checkAppRelease -------------------------------------------------------

test('a repository tag ahead of the published release is flagged as out of date', async () => {
  const { fetchImpl } = makeFetch({
    release: { tag_name: 'v1.0.0', html_url: 'https://github.com/owner/repo/releases/tag/v1.0.0' },
    tags: [{ name: 'v1.1.0' }, { name: 'v1.0.0' }],
  })
  const report = await checkAppRelease({ github, env: { VITE_APP_VERSION: '1.0.0' }, fetchImpl })
  assert.equal(report.updateAvailable, true)
  assert.equal(report.upToDate, false)
  assert.equal(report.published.version, '1.0.0')
  assert.deepEqual(report.newest, { tag: 'v1.1.0', version: '1.1.0' })
  assert.equal(report.runningVersion, '1.0.0')
})

test('a published release matching the newest tag is up to date', async () => {
  const { fetchImpl } = makeFetch({
    release: { tag_name: 'v1.0.0' },
    tags: [{ name: 'v1.0.0' }],
  })
  const report = await checkAppRelease({ github, fetchImpl })
  assert.equal(report.updateAvailable, false)
  assert.equal(report.upToDate, true)
})

test('a tag with no published release yet is out of date', async () => {
  const { fetchImpl } = makeFetch({ tags: [{ name: 'v1.0.0' }] })
  const report = await checkAppRelease({ github, fetchImpl })
  assert.equal(report.published, null)
  assert.equal(report.updateAvailable, true)
})

// ---- updateAppRelease ------------------------------------------------------

test('updateAppRelease dispatches the release workflow for the newest tag', async () => {
  const { fetchImpl, calls } = makeFetch({
    release: { tag_name: 'v1.0.0' },
    tags: [{ name: 'v1.1.0' }, { name: 'v1.0.0' }],
  })
  const report = await updateAppRelease({ github, fetchImpl })
  assert.equal(report.dispatched, true)
  assert.equal(report.workflow, 'release-apk.yml')
  assert.equal(report.ref, 'v1.1.0')

  const dispatch = calls.find((call) => call.pathname.includes('/actions/workflows/'))
  assert.ok(dispatch, 'the release workflow must be dispatched')
  assert.equal(dispatch.method, 'POST')
  assert.match(dispatch.pathname, /\/actions\/workflows\/release-apk\.yml\/dispatches$/)
  assert.deepEqual(JSON.parse(dispatch.body), { ref: 'v1.1.0' })
})

test('updateAppRelease does nothing when the release already matches', async () => {
  const { fetchImpl, calls } = makeFetch({
    release: { tag_name: 'v1.0.0' },
    tags: [{ name: 'v1.0.0' }],
  })
  const report = await updateAppRelease({ github, fetchImpl })
  assert.equal(report.dispatched, false)
  assert.equal(calls.some((call) => call.pathname.includes('/actions/workflows/')), false)
})

test('a rejected GitHub token surfaces as a status-carrying error', async () => {
  const fetchImpl = async (url) => {
    const { pathname } = new URL(url)
    if (pathname.endsWith('/releases/latest')) return jsonResponse({ message: 'Bad credentials' }, 401)
    return jsonResponse([])
  }
  await assert.rejects(
    () => checkAppRelease({ github, fetchImpl }),
    (error) => error.status === 401,
  )
})

// ---- buildAppRelease (the "Build App" script) ------------------------------

test('nextPatchVersion advances the patch and ignores non-version input', () => {
  assert.equal(nextPatchVersion('1.2.0'), '1.2.1')
  assert.equal(nextPatchVersion('v2.0.9'), '2.0.10')
  assert.equal(nextPatchVersion(''), '')
  assert.equal(nextPatchVersion('nightly'), '')
})

test('resolveNextAppVersion advances the highest known version', () => {
  // The newest tag wins when it is ahead of everything else.
  assert.equal(resolveNextAppVersion({ newest: { version: '1.5.0' }, env: { VITE_APP_VERSION: '1.0.0' } }), '1.5.1')
  assert.equal(resolveNextAppVersion({ published: { version: '2.1.0' }, env: { VITE_APP_VERSION: '1.0.0' } }), '2.1.1')
  assert.equal(resolveNextAppVersion({ env: { VITE_APP_VERSION: '3.4.0' } }), '3.4.1')
  // A build version ahead of the tags must never be walked backwards.
  assert.equal(
    resolveNextAppVersion({
      newest: { version: '1.0.0' },
      published: { version: '1.0.0' },
      env: { VITE_APP_VERSION: '1.2.0' },
    }),
    '1.2.1',
  )
  // Nothing version-like anywhere yields an empty string.
  assert.equal(resolveNextAppVersion({ newest: { version: 'nightly' } }), '')
  assert.equal(resolveNextAppVersion({}), '')
})

test('buildAppRelease dispatches the release workflow with the next version', async () => {
  const { fetchImpl, calls } = makeFetch({
    release: { tag_name: 'v1.0.0' },
    tags: [{ name: 'v1.0.0' }],
  })
  const report = await buildAppRelease({ github, fetchImpl })
  assert.equal(report.version, '1.0.1')
  assert.equal(report.dispatched, true)
  assert.equal(report.workflow, 'release-apk.yml')

  const dispatch = calls.find((call) => call.pathname.includes('/actions/workflows/'))
  assert.ok(dispatch, 'the release workflow must be dispatched')
  assert.equal(dispatch.method, 'POST')
  assert.match(dispatch.pathname, /\/actions\/workflows\/release-apk\.yml\/dispatches$/)
  assert.deepEqual(JSON.parse(dispatch.body), { ref: 'main', inputs: { version: '1.0.1' } })
})

test('buildAppRelease never proposes a version below the running build', async () => {
  const { fetchImpl, calls } = makeFetch({ release: { tag_name: 'v1.0.0' }, tags: [{ name: 'v1.0.0' }] })
  const report = await buildAppRelease({ github, env: { VITE_APP_VERSION: '1.2.0' }, fetchImpl })
  assert.equal(report.version, '1.2.1')
  const dispatch = calls.find((call) => call.pathname.includes('/actions/workflows/'))
  assert.deepEqual(JSON.parse(dispatch.body), { ref: 'main', inputs: { version: '1.2.1' } })
})

test('buildAppRelease honours an explicit version and rejects a malformed one', async () => {
  const { fetchImpl, calls } = makeFetch({ release: { tag_name: 'v1.0.0' }, tags: [{ name: 'v1.0.0' }] })
  const report = await buildAppRelease({ github, fetchImpl, version: 'v2.3.4' })
  assert.equal(report.version, '2.3.4')
  const dispatch = calls.find((call) => call.pathname.includes('/actions/workflows/'))
  assert.deepEqual(JSON.parse(dispatch.body), { ref: 'main', inputs: { version: '2.3.4' } })

  await assert.rejects(
    () => buildAppRelease({ github, fetchImpl, version: 'not-a-version' }),
    (error) => error.service === 'input' && error.status === 400,
  )
})

// ---- Wiring ----------------------------------------------------------------

test('the maintenance endpoint exposes the release-status script', () => {
  const endpoint = fs.readFileSync(path.join(root, 'server/admin/maintenance.js'), 'utf8')
  assert.match(endpoint, /action === 'release-status'/)
  assert.match(endpoint, /updateAppRelease/)
  assert.match(endpoint, /GITHUB_DEPLOY_TOKEN/)
})

test('the release check keeps the server free of the browser bundle', () => {
  const module = fs.readFileSync(path.join(root, 'server/admin/releaseStatus.js'), 'utf8')
  const importLines = module.split('\n').filter((line) => /^\s*import\b/.test(line)).join('\n')
  const code = module.replace(/^\s*\/\/.*$/gm, '')
  assert.doesNotMatch(importLines, /src\/lib/, 'the server module must not import the browser bundle')
  assert.doesNotMatch(code, /import\.meta\.env/, 'the server module must not read import.meta.env')
})

test('the admin panel renders the release run-script', () => {
  const panel = fs.readFileSync(path.join(root, 'src/components/AdminMaintenancePanel.jsx'), 'utf8')
  assert.match(panel, /action: 'release-status'/)
  assert.match(panel, /App release/)
})

test('the maintenance endpoint exposes the build-app script', () => {
  const endpoint = fs.readFileSync(path.join(root, 'server/admin/maintenance.js'), 'utf8')
  assert.match(endpoint, /action === 'build-app'/)
  assert.match(endpoint, /buildAppRelease/)
})

test('the admin panel renders the build-app run-script', () => {
  const panel = fs.readFileSync(path.join(root, 'src/components/AdminMaintenancePanel.jsx'), 'utf8')
  assert.match(panel, /action: 'build-app'/)
  assert.match(panel, /Build app/)
})

test('the settings page exposes the App version section', () => {
  const page = fs.readFileSync(path.join(root, 'src/pages/SettingsPage.jsx'), 'utf8')
  assert.match(page, /id: 'version'/)
  assert.match(page, /<AppVersionSettings \/>/)

  const component = fs.readFileSync(path.join(root, 'src/components/chat/settings/AppVersionSettings.jsx'), 'utf8')
  assert.match(component, /currentAppVersion/)
  assert.match(component, /checkForUpdate/)
})
