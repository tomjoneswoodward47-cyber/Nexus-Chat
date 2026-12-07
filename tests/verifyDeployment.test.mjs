import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { currentGitSha, loadEnv, parseArgs, verifyDeployment } from '../scripts/verify-deployment.mjs'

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

const ENV = { VERCEL_TOKEN: 'tok', VERCEL_PROJECT_ID: 'prj', GITHUB_SHA: 'sha-new' }

// ---- env + arg parsing ----------------------------------------------------

test('loadEnv gives .env.local priority and the process env the final say', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-env-'))
  try {
    fs.writeFileSync(path.join(dir, '.env'), 'VERCEL_TOKEN=from-env\nONLY_ENV=1\n')
    fs.writeFileSync(path.join(dir, '.env.production'), 'VERCEL_TOKEN=from-production\n')
    fs.writeFileSync(path.join(dir, '.env.local'), 'VERCEL_TOKEN=from-local\nONLY_LOCAL=1\n')

    const localWins = loadEnv(dir, {})
    assert.equal(localWins.VERCEL_TOKEN, 'from-local', 'the local file is most specific')
    assert.equal(localWins.ONLY_ENV, '1')
    assert.equal(localWins.ONLY_LOCAL, '1')

    const processWins = loadEnv(dir, { VERCEL_TOKEN: 'from-process' })
    assert.equal(processWins.VERCEL_TOKEN, 'from-process')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('parseArgs reads the sha, timeout, interval and json flags', () => {
  assert.deepEqual(parseArgs(['--sha=abc123', '--timeout=600', '--interval=15', '--json']), {
    sha: 'abc123',
    timeoutMs: 600000,
    intervalMs: 15000,
    json: true,
  })
  assert.deepEqual(parseArgs([]), { sha: '', timeoutMs: undefined, intervalMs: undefined, json: false })
})

test('currentGitSha is best-effort and never throws when git is unavailable', () => {
  assert.equal(currentGitSha({ root: '.', exec: () => 'deadbeef\n' }), 'deadbeef')
  assert.equal(currentGitSha({ root: '.', exec: () => { throw new Error('no git') } }), '')
})

// ---- verdicts -------------------------------------------------------------

test('verifyDeployment skips with an actionable reason when unconfigured', async () => {
  const { fetchImpl, calls } = makeFetch(() => { throw new Error('fetch must not be called') })
  const result = await verifyDeployment({ env: {}, sha: 'sha', fetchImpl, log: () => {} })
  assert.equal(result.status, 'unconfigured')
  assert.match(result.reason, /VERCEL_TOKEN/)
  assert.equal(calls.length, 0, 'no network call without credentials')
})

test('verifyDeployment reports READY with the deployment id and url', async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse({
    deployments: [{ uid: 'dpl_new', state: 'READY', url: 'nexus.vercel.app', meta: { githubCommitSha: 'sha-new' } }],
  }))
  const result = await verifyDeployment({ env: ENV, sha: 'sha-new', fetchImpl, sleep: async () => {}, log: () => {} })
  assert.equal(result.status, 'ready')
  assert.equal(result.id, 'dpl_new')
  assert.equal(result.url, 'https://nexus.vercel.app')
})

test('verifyDeployment reports a failure when the deployment errors', async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse({
    deployments: [{ uid: 'dpl_new', state: 'ERROR', meta: { githubCommitSha: 'sha-new' } }],
  }))
  const result = await verifyDeployment({ env: ENV, sha: 'sha-new', fetchImpl, sleep: async () => {}, log: () => {} })
  assert.equal(result.status, 'failed')
  assert.equal(result.sha, 'sha-new')
})

test('verifyDeployment reports a timeout when the commit never reaches READY', async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse({ deployments: [] }))
  let ticks = 0
  const now = () => { ticks += 1_000_000; return ticks }
  const result = await verifyDeployment({
    env: ENV,
    sha: 'sha-new',
    fetchImpl,
    sleep: async () => {},
    now,
    timeoutMs: 1000,
    log: () => {},
  })
  assert.equal(result.status, 'timeout')
})

// ---- source contract ------------------------------------------------------

test('the verify helper reuses the deploy poller and reads the scoped tokens', () => {
  const script = sourceOf('scripts/verify-deployment.mjs')
  assert.match(script, /trigger-production-deploy\.mjs/)
  assert.match(script, /\/v7\/deployments|pollForDeployment/)
  assert.match(script, /VERCEL_TOKEN/)
  assert.match(script, /VERCEL_PROJECT_ID/)
})
