import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  deploymentSha,
  fetchProductionDeployments,
  pollForDeployment,
  requestRollback,
  resolveDeployConfig,
  runProductionDeploy,
  selectDeploymentForSha,
  selectRollbackTarget,
  triggerDeployHook,
} from '../scripts/trigger-production-deploy.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceOf = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

function jsonResponse(body, status = 200) {
  return { ok: status < 400, status, text: async () => JSON.stringify(body) }
}

function makeFetch(handler) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    return handler(String(url), options)
  }
  return { fetchImpl, calls }
}

// ---- runner behaviour -----------------------------------------------------

test('deploy config resolves the hook, project and commit, preferring the org id', () => {
  const config = resolveDeployConfig({
    VERCEL_DEPLOY_HOOK_URL: ' https://api.vercel.com/v1/integrations/deploy/prj/hook ',
    VERCEL_TOKEN: 'tok',
    VERCEL_PROJECT_ID: 'prj_1',
    VERCEL_ORG_ID: 'team_1',
    GITHUB_SHA: 'abc123',
  })
  assert.deepEqual(config, {
    hookUrl: 'https://api.vercel.com/v1/integrations/deploy/prj/hook',
    token: 'tok',
    projectId: 'prj_1',
    teamId: 'team_1',
    sha: 'abc123',
  })
  assert.equal(resolveDeployConfig({ VERCEL_TEAM_ID: 'team_2' }).teamId, 'team_2')
})

test('the deploy hook is triggered with a POST and returns the job', async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ job: { id: 'job_1', state: 'PENDING' } }))
  const job = await triggerDeployHook('https://hook', { fetchImpl })
  assert.deepEqual(job, { id: 'job_1', state: 'PENDING' })
  assert.equal(calls[0].options.method, 'POST')
})

test('a rejected deploy hook throws instead of pretending to deploy', async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse({ error: 'nope' }, 400))
  await assert.rejects(triggerDeployHook('https://hook', { fetchImpl }), /rejected the request \(HTTP 400\)/)
})

test('production deployments are listed for the project and team', async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ deployments: [{ uid: 'dpl' }] }))
  const deployments = await fetchProductionDeployments(
    { token: 'tok', projectId: 'prj_1', teamId: 'team_1' },
    { fetchImpl },
  )
  assert.equal(deployments.length, 1)
  const url = new URL(calls[0].url)
  assert.equal(url.pathname, '/v7/deployments')
  assert.equal(url.searchParams.get('projectId'), 'prj_1')
  assert.equal(url.searchParams.get('target'), 'production')
  assert.equal(url.searchParams.get('teamId'), 'team_1')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer tok')
})

test('deployments are matched to the pushed commit across metadata shapes', () => {
  const deployments = [
    { uid: 'a', state: 'READY', gitSource: { sha: 'aaa' } },
    { uid: 'b', state: 'BUILDING', meta: { githubCommitSha: 'bbb' } },
  ]
  assert.equal(deploymentSha(deployments[1]), 'bbb')
  assert.equal(selectDeploymentForSha(deployments, 'bbb').uid, 'b')
  assert.equal(selectDeploymentForSha(deployments, 'zzz'), null)
})

test('the rollback target is the newest READY production deployment that is not the new commit', () => {
  const deployments = [
    { uid: 'new', state: 'BUILDING', meta: { githubCommitSha: 'sha-new' } },
    { uid: 'prev', state: 'READY', meta: { githubCommitSha: 'sha-old' } },
    { uid: 'older', state: 'READY', meta: { githubCommitSha: 'sha-older' } },
  ]
  assert.equal(selectRollbackTarget(deployments, 'sha-new').uid, 'prev')
  assert.equal(
    selectRollbackTarget([{ uid: 'x', state: 'ERROR', meta: { githubCommitSha: 'o' } }], 'sha-new'),
    null,
  )
})

test('a rollback posts to the documented rollback endpoint', async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({}, 201))
  await requestRollback({ token: 'tok', projectId: 'prj_1', teamId: 'team_1' }, 'dpl_old', { fetchImpl })
  const url = new URL(calls[0].url)
  assert.equal(url.pathname, '/v1/projects/prj_1/rollback/dpl_old')
  assert.equal(url.searchParams.get('teamId'), 'team_1')
  assert.equal(calls[0].options.method, 'POST')
})

test('polling resolves once the deployment for the commit is READY', async () => {
  let list = 0
  const { fetchImpl } = makeFetch(() => {
    list += 1
    return jsonResponse({
      deployments: [{ uid: 'dpl_new', state: list < 2 ? 'BUILDING' : 'READY', meta: { githubCommitSha: 'sha' } }],
    })
  })
  const result = await pollForDeployment({ token: 't', projectId: 'p', sha: 'sha' }, { fetchImpl, sleep: async () => {} })
  assert.equal(result.status, 'ready')
  assert.equal(result.deployment.uid, 'dpl_new')
})

test('polling fails fast when the deployment errors', async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse({
    deployments: [{ uid: 'dpl_new', state: 'ERROR', meta: { githubCommitSha: 'sha' } }],
  }))
  const result = await pollForDeployment({ token: 't', projectId: 'p', sha: 'sha' }, { fetchImpl, sleep: async () => {} })
  assert.equal(result.status, 'failed')
  assert.match(result.reason, /ERROR/)
})

test('polling times out when the deployment never becomes READY', async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse({ deployments: [] }))
  let ticks = 0
  const now = () => { ticks += 1_000_000; return ticks }
  const result = await pollForDeployment(
    { token: 't', projectId: 'p', sha: 'abcdef1' },
    { fetchImpl, sleep: async () => {}, now, timeoutMs: 1000 },
  )
  assert.equal(result.status, 'timeout')
  assert.match(result.reason, /abcdef1/)
})

test('the runner skips cleanly when no deploy hook is configured', async () => {
  const { fetchImpl, calls } = makeFetch(() => { throw new Error('fetch must not be called') })
  const result = await runProductionDeploy({ env: {}, fetchImpl, log: () => {}, writeSummary: () => {} })
  assert.equal(result.status, 'skipped')
  assert.equal(calls.length, 0)
})

test('the runner triggers the hook, verifies READY and does not roll back on success', async () => {
  const env = {
    VERCEL_DEPLOY_HOOK_URL: 'https://hook',
    VERCEL_TOKEN: 't',
    VERCEL_PROJECT_ID: 'prj',
    GITHUB_SHA: 'sha-new',
  }
  let list = 0
  const { fetchImpl, calls } = makeFetch((url) => {
    if (url === 'https://hook') return jsonResponse({ job: { id: 'job_1', state: 'PENDING' } })
    list += 1
    if (list === 1) {
      return jsonResponse({ deployments: [{ uid: 'dpl_old', state: 'READY', meta: { githubCommitSha: 'sha-old' } }] })
    }
    return jsonResponse({
      deployments: [
        { uid: 'dpl_new', state: 'READY', url: 'nexus.vercel.app', meta: { githubCommitSha: 'sha-new' } },
        { uid: 'dpl_old', state: 'READY', meta: { githubCommitSha: 'sha-old' } },
      ],
    })
  })
  const result = await runProductionDeploy({ env, fetchImpl, sleep: async () => {}, log: () => {}, writeSummary: () => {} })
  assert.equal(result.status, 'deployed')
  assert.ok(calls.some((call) => call.url === 'https://hook' && call.options.method === 'POST'))
  assert.ok(!calls.some((call) => call.url.includes('/rollback/')))
})

test('the runner rolls production back when the new deployment fails', async () => {
  const env = {
    VERCEL_DEPLOY_HOOK_URL: 'https://hook',
    VERCEL_TOKEN: 't',
    VERCEL_PROJECT_ID: 'prj',
    GITHUB_SHA: 'sha-new',
  }
  let list = 0
  const { fetchImpl, calls } = makeFetch((url) => {
    if (url === 'https://hook') return jsonResponse({ job: { id: 'job_1' } })
    list += 1
    if (list === 1) {
      return jsonResponse({ deployments: [{ uid: 'dpl_old', state: 'READY', meta: { githubCommitSha: 'sha-old' } }] })
    }
    return jsonResponse({ deployments: [{ uid: 'dpl_new', state: 'ERROR', meta: { githubCommitSha: 'sha-new' } }] })
  })
  const result = await runProductionDeploy({ env, fetchImpl, sleep: async () => {}, log: () => {}, writeSummary: () => {} })
  assert.equal(result.status, 'failed')
  assert.equal(result.rolledBack, true)
  assert.ok(calls.some((call) => call.url.includes('/rollback/dpl_old') && call.options.method === 'POST'))
})

test('the runner triggers the hook even without verification secrets', async () => {
  const env = { VERCEL_DEPLOY_HOOK_URL: 'https://hook', GITHUB_SHA: 'sha-new' }
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ job: { id: 'job_1' } }))
  const result = await runProductionDeploy({ env, fetchImpl, log: () => {}, writeSummary: () => {} })
  assert.equal(result.status, 'triggered')
  assert.equal(calls.length, 1)
})

// ---- workflow + script source contract ------------------------------------

test('the deploy workflow runs on every push to main and supports manual runs', () => {
  const workflow = sourceOf('.github/workflows/deploy-production.yml')
  assert.match(workflow, /on:\s*\n\s*push:\s*\n\s*branches:\s*\[main\]/)
  assert.match(workflow, /workflow_dispatch:/)
})

test('the deploy workflow keeps least-privilege permissions and never cancels a live deploy', () => {
  const workflow = sourceOf('.github/workflows/deploy-production.yml')
  assert.match(workflow, /permissions:\s*\n\s*contents:\s*read/)
  assert.match(workflow, /concurrency:\s*\n\s*group:\s*production-deploy\s*\n\s*cancel-in-progress:\s*false/)
})

test('the deploy workflow gates on lint, tests, env validation and a build', () => {
  const workflow = sourceOf('.github/workflows/deploy-production.yml')
  assert.match(workflow, /npm run lint/)
  assert.match(workflow, /npm test/)
  // `npm test` must still run the whole suite, with a forced exit so a lingering
  // handle can never stall the gate.
  const pkg = JSON.parse(sourceOf('package.json'))
  assert.match(pkg.scripts.test, /node --test --test-force-exit "tests\/\*\.test\.mjs"/)
  assert.match(workflow, /npm run env:validate/)
  assert.match(workflow, /npm run build/)
  assert.match(workflow, /verify-build-artifacts\.mjs/)
})

test('the deploy workflow is a gate only and no longer fires a no-op deploy hook', () => {
  const workflow = sourceOf('.github/workflows/deploy-production.yml')
  // Production deploys come from Vercel's Git integration, so the workflow must
  // not run the hook runner: without the Vercel secrets it silently skipped and
  // still reported success, which hid the fact that nothing was deploying.
  assert.doesNotMatch(workflow, /node scripts\/trigger-production-deploy\.mjs/)
  assert.doesNotMatch(workflow, /secrets\.VERCEL_DEPLOY_HOOK_URL/)
  assert.doesNotMatch(workflow, /secrets\.VERCEL_TOKEN/)
  assert.doesNotMatch(workflow, /needs:\s*validate/)
})

test('the deploy workflow never handles server secrets or local env files', () => {
  const workflow = sourceOf('.github/workflows/deploy-production.yml')
  assert.doesNotMatch(workflow, /secrets\.SUPABASE_SERVICE_ROLE|\.env\.local/)
})

test('the runner verifies against the Vercel API and reports through the step summary', () => {
  const script = sourceOf('scripts/trigger-production-deploy.mjs')
  assert.match(script, /\/v7\/deployments/)
  assert.match(script, /\/rollback\//)
  assert.match(script, /GITHUB_STEP_SUMMARY/)
  assert.match(script, /VERCEL_DEPLOY_HOOK_URL/)
})

// ---- static-deploy asset contract -----------------------------------------
// A stale index.html still points at content-hashed chunks a later deploy
// removed; the browser then reports "Failed to load module script ... MIME type
// of text/html" and every lazy route blanks. These guards keep the deploy
// configuration that prevents it in place.

test('vercel.json returns 404 for a missing asset instead of falling back to index.html', () => {
  const config = JSON.parse(sourceOf('vercel.json'))
  const spa = (config.rewrites || []).find((rewrite) => rewrite.destination === '/index.html')
  assert.ok(spa, 'a catch-all SPA rewrite serves client routes')
  // The SPA fallback must exclude hashed assets so a chunk a later deploy removed
  // answers a real 404, never the HTML entry document (the stale-chunk MIME bug).
  assert.match(spa.source, /assets\//, 'the SPA rewrite excludes /assets/')
  // It must also exclude /api so dynamic serverless routes reach their handlers
  // instead of being swallowed by the entry document.
  assert.match(spa.source, /api\//, 'the SPA rewrite excludes /api/')
})

test('vercel.json keeps Git-triggered production deployments enabled for main', () => {
  const config = JSON.parse(sourceOf('vercel.json'))
  // Vercel's own Git integration is the production deploy path: a push to main
  // must auto-deploy. Re-adding `git.deploymentEnabled: { main: false }` (without
  // first configuring the Actions deploy-hook secrets) silently stops every
  // production deploy, because the workflow's deploy job then skips.
  assert.notEqual(
    config.git?.deploymentEnabled?.main,
    false,
    'Git auto-deploy must stay enabled for main',
  )
})

test('vercel.json and _headers keep the HTML entry revalidating and hashed assets immutable', () => {
  const config = JSON.parse(sourceOf('vercel.json'))
  const headerFor = (source) => config.headers.find((entry) => entry.source === source)?.headers || []
  const valueFor = (source, key) => headerFor(source).find((h) => h.key === key)?.value || ''
  assert.match(valueFor('/index.html', 'Cache-Control'), /max-age=0, must-revalidate/)
  assert.match(valueFor('/assets/(.*)', 'Cache-Control'), /immutable/)

  const headers = sourceOf('public/_headers')
  assert.match(headers, /\/index\.html\n\s+Cache-Control: public, max-age=0, must-revalidate/)
  assert.match(headers, /\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/)
})

test('the entry heals a stale-chunk load failure instead of collapsing the app', () => {
  const main = sourceOf('src/main.jsx')
  assert.match(main, /vite:preloadError/, 'a preload failure is caught')
  assert.match(main, /window\.location\.reload\(\)/, 'the app reloads once to fetch the new hashes')
})

test('the service worker never answers a failed subresource with a synthetic 503', () => {
  const sw = sourceOf('public/sw.js')
  assert.match(sw, /Response\.error\(\)/, 'a failed subresource surfaces as a network error')
  // The single remaining 503 belongs to the offline navigation fallback; a
  // subresource request must not be answered with a 503 body that masquerades
  // as the asset (a bogus "503" plus a MIME mismatch in the console).
  assert.equal((sw.match(/status: 503/g) || []).length, 1, 'only the navigation fallback keeps a 503')
  assert.match(sw, /request\.mode === 'navigate'/)
})
