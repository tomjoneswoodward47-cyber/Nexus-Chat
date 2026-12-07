#!/usr/bin/env node
// Local deployment-verification helper.
//
// After a push to `main`, GitHub Actions runs .github/workflows/deploy-production.yml,
// which triggers a Vercel production deploy and rolls back on failure. This helper
// polls the same Vercel REST API from your machine and reports whether the
// deployment for a given commit reached READY, so you do not have to babysit the
// Actions tab.
//
// Usage:
//   npm run deploy:verify                  # verify the current HEAD commit
//   npm run deploy:verify -- --sha=<sha>   # verify a specific commit
//   node scripts/verify-deployment.mjs --timeout=600 --interval=15 --json
//
// Environment (read from .env / .env.production / .env.local, local wins, then
// the process environment):
//   VERCEL_TOKEN        Vercel API token (required)
//   VERCEL_PROJECT_ID   Vercel project id (required)
//   VERCEL_ORG_ID       Team/org id (optional; personal projects omit it)
//
// Exit codes: 0 = READY, 1 = failed / timed out, 2 = not configured.

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseEnv } from './generate-calling-secrets.mjs'
import {
  deploymentId,
  pollForDeployment,
  resolveDeployConfig,
} from './trigger-production-deploy.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Same precedence as the readiness gate and credential store: the local file is
// most specific, so it wins over .env / .env.production, then the process env.
export function loadEnv(root = ROOT, baseEnv = process.env) {
  const merged = {}
  for (const file of ['.env', '.env.production', '.env.local']) {
    const full = path.join(root, file)
    if (!fs.existsSync(full)) continue
    Object.assign(merged, parseEnv(fs.readFileSync(full, 'utf8')))
  }
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value != null && value !== '') merged[key] = value
  }
  return merged
}

export function currentGitSha({ root = ROOT, exec = execFileSync } = {}) {
  try {
    return String(exec('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })).trim()
  } catch {
    return ''
  }
}

export function parseArgs(argv) {
  const options = { sha: '', timeoutMs: undefined, intervalMs: undefined, json: false }
  for (const arg of argv) {
    const [flag, value] = arg.split('=')
    if (flag === '--sha') options.sha = String(value || '').trim()
    else if (flag === '--timeout') options.timeoutMs = (Number(value) || 0) * 1000 || undefined
    else if (flag === '--interval') options.intervalMs = (Number(value) || 0) * 1000 || undefined
    else if (flag === '--json') options.json = true
  }
  return options
}

export function deploymentUrl(deployment) {
  if (!deployment) return ''
  if (deployment.url) return `https://${deployment.url}`
  return String(deployment.inspectorUrl || '')
}

// Returns a normalised verdict:
//   { status: 'ready' | 'failed' | 'timeout' | 'unconfigured', sha, reason?, deployment?, url? }
export async function verifyDeployment({
  env = loadEnv(),
  sha = '',
  timeoutMs,
  intervalMs,
  fetchImpl = fetch,
  sleep,
  now,
  log = console.log,
} = {}) {
  const config = resolveDeployConfig(env)
  const commit = String(sha || config.sha || '').trim()

  if (!config.token || !config.projectId) {
    return {
      status: 'unconfigured',
      sha: commit,
      reason: 'VERCEL_TOKEN and VERCEL_PROJECT_ID are required to verify a deployment.',
    }
  }
  if (!commit) {
    return {
      status: 'unconfigured',
      sha: '',
      reason: 'No commit SHA to verify (pass --sha=<sha> or run from a git working tree).',
    }
  }

  config.sha = commit
  log(`Verifying the production deployment for ${commit.slice(0, 7)}…`)

  const result = await pollForDeployment(config, { fetchImpl, sleep, now, timeoutMs, intervalMs, log })

  if (result.status === 'ready') {
    const deployment = result.deployment
    return { status: 'ready', sha: commit, deployment, url: deploymentUrl(deployment), id: deploymentId(deployment) }
  }
  return {
    status: result.status === 'failed' ? 'failed' : 'timeout',
    sha: commit,
    reason: result.reason,
    deployment: result.deployment || null,
  }
}

function printHuman(result) {
  const short = result.sha ? result.sha.slice(0, 7) : 'unknown'
  if (result.status === 'ready') {
    console.log(`[deploy-verify] READY — deployment ${result.id} for ${short} is live${result.url ? ` (${result.url})` : ''}.`)
    return
  }
  if (result.status === 'unconfigured') {
    console.error(`[deploy-verify] SKIP — ${result.reason}`)
    console.error('[deploy-verify] Set VERCEL_TOKEN and VERCEL_PROJECT_ID (e.g. in .env.local) and retry.')
    return
  }
  console.error(`[deploy-verify] ${result.status.toUpperCase()} — the deployment for ${short} did not reach READY: ${result.reason}.`)
  console.error('[deploy-verify] Check the run at https://github.com/tomjoneswoodward47-cyber/Nexus-Chat/actions')
}

const isEntry = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isEntry) {
  const options = parseArgs(process.argv.slice(2))
  const env = loadEnv()
  const sha = options.sha || env.GITHUB_SHA || currentGitSha()
  const log = options.json ? () => {} : console.log

  verifyDeployment({ env, sha, timeoutMs: options.timeoutMs, intervalMs: options.intervalMs, log })
    .then((result) => {
      if (options.json) console.log(JSON.stringify(result, null, 2))
      else printHuman(result)
      if (result.status === 'ready') process.exitCode = 0
      else if (result.status === 'unconfigured') process.exitCode = 2
      else process.exitCode = 1
    })
    .catch((error) => {
      console.error(`[deploy-verify] ${error.message}`)
      process.exitCode = 1
    })
}
