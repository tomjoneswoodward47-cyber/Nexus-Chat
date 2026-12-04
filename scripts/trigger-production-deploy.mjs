#!/usr/bin/env node
// Automated production deployment runner, invoked by
// .github/workflows/deploy-production.yml after the pre-deployment gate
// (lint + project rules, the full test suite, environment validation and a
// production build) has passed.
//
// It makes the production deploy self-driving and self-checking:
//   1. Records the currently-live production deployment as the rollback target.
//   2. Triggers the Vercel Production deploy hook (branch: main).
//   3. Polls the Vercel REST API until the deployment for THIS commit is READY,
//      or fails / times out.
//   4. On failure, rolls production back to the recorded deployment.
//   5. Writes a GitHub step summary and exits non-zero on failure.
//
// Environment:
//   VERCEL_DEPLOY_HOOK_URL  Production deploy hook (branch main). When unset the
//                           step is skipped with a notice, so an unconfigured
//                           repository stays green (matching credential-rotation).
//   GITHUB_SHA              The commit being deployed (set by Actions).
//   VERCEL_TOKEN            Vercel API token (needed for verify + rollback).
//   VERCEL_PROJECT_ID       Vercel project id (needed for verify + rollback).
//   VERCEL_ORG_ID           Vercel team/org id (omit for a personal project).

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const DEFAULT_POLL_TIMEOUT_MS = 15 * 60 * 1000
const DEFAULT_POLL_INTERVAL_MS = 10 * 1000
const TERMINAL_FAILURE_STATES = new Set(['ERROR', 'CANCELED'])

export function resolveDeployConfig(env = process.env) {
  return {
    hookUrl: String(env.VERCEL_DEPLOY_HOOK_URL || '').trim(),
    token: String(env.VERCEL_TOKEN || '').trim(),
    projectId: String(env.VERCEL_PROJECT_ID || '').trim(),
    teamId: String(env.VERCEL_ORG_ID || env.VERCEL_TEAM_ID || '').trim(),
    sha: String(env.GITHUB_SHA || '').trim(),
  }
}

function vercelEndpoint(config, pathname, query = {}) {
  const url = new URL(pathname, 'https://api.vercel.com')
  if (config.teamId) url.searchParams.set('teamId', config.teamId)
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
  }
  return url
}

async function vercelRequest(config, pathname, { method = 'GET', query, body, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(vercelEndpoint(config, pathname, query), {
    method,
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let payload = {}
  try {
    payload = text ? JSON.parse(text) : {}
  } catch {
    payload = {}
  }
  if (!response.ok) {
    const code = payload?.error?.code ? `, ${payload.error.code}` : ''
    throw new Error(`Vercel API ${method} ${pathname} failed (HTTP ${response.status}${code}).`)
  }
  return payload
}

export async function triggerDeployHook(hookUrl, { fetchImpl = fetch } = {}) {
  const response = await fetchImpl(hookUrl, { method: 'POST' })
  const text = await response.text()
  let payload = {}
  try {
    payload = text ? JSON.parse(text) : {}
  } catch {
    payload = {}
  }
  if (!response.ok) {
    throw new Error(`the production deploy hook rejected the request (HTTP ${response.status})`)
  }
  return { id: payload?.job?.id || '', state: payload?.job?.state || 'PENDING' }
}

// A deployment's commit is exposed in different places depending on how Vercel
// built it, so all three shapes are considered.
export function deploymentSha(deployment) {
  return String(deployment?.meta?.githubCommitSha || deployment?.gitSource?.sha || deployment?.sha || '')
}

export function deploymentId(deployment) {
  return String(deployment?.uid || deployment?.id || '')
}

export async function fetchProductionDeployments(config, { fetchImpl = fetch, limit = 20 } = {}) {
  const payload = await vercelRequest(config, '/v7/deployments', {
    query: { projectId: config.projectId, target: 'production', limit },
    fetchImpl,
  })
  return Array.isArray(payload.deployments) ? payload.deployments : []
}

export function selectDeploymentForSha(deployments, sha) {
  return deployments.find((deployment) => deploymentSha(deployment) === sha) || null
}

export function selectRollbackTarget(deployments, sha) {
  return deployments.find((deployment) => String(deployment?.state || '').toUpperCase() === 'READY'
    && deploymentSha(deployment) !== sha) || null
}

export async function requestRollback(config, targetDeploymentId, { fetchImpl = fetch } = {}) {
  await vercelRequest(config, `/v1/projects/${encodeURIComponent(config.projectId)}/rollback/${encodeURIComponent(targetDeploymentId)}`, {
    method: 'POST',
    body: {},
    fetchImpl,
  })
}

export async function pollForDeployment(config, {
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs = DEFAULT_POLL_TIMEOUT_MS,
  intervalMs = DEFAULT_POLL_INTERVAL_MS,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  const deadline = now() + timeoutMs
  let lastState = ''
  for (;;) {
    const deployments = await fetchProductionDeployments(config, { fetchImpl })
    const deployment = selectDeploymentForSha(deployments, config.sha)
    if (deployment) {
      const state = String(deployment.state || '').toUpperCase()
      if (state !== lastState) {
        log(`Deployment ${deploymentId(deployment)} state: ${state}`)
        lastState = state
      }
      if (state === 'READY') return { status: 'ready', deployment }
      if (TERMINAL_FAILURE_STATES.has(state)) {
        return { status: 'failed', deployment, reason: `deployment entered ${state}` }
      }
    } else if (!lastState) {
      log('Waiting for Vercel to register the production deployment…')
      lastState = 'pending'
    }
    if (now() >= deadline) {
      return {
        status: 'timeout',
        deployment: deployment || null,
        reason: `no READY deployment for ${config.sha.slice(0, 7) || 'the pushed commit'} within ${Math.round(timeoutMs / 1000)}s`,
      }
    }
    await sleep(intervalMs)
  }
}

function defaultWriteSummary(markdown) {
  const target = process.env.GITHUB_STEP_SUMMARY
  if (!target) return
  try {
    fs.appendFileSync(target, markdown)
  } catch {
    // The step summary is best-effort and must never fail the deploy.
  }
}

export async function runProductionDeploy({
  env = process.env,
  fetchImpl = fetch,
  sleep,
  now,
  timeoutMs,
  intervalMs,
  log = console.log,
  writeSummary = defaultWriteSummary,
} = {}) {
  const config = resolveDeployConfig(env)

  if (!config.hookUrl) {
    log('::notice::VERCEL_DEPLOY_HOOK_URL is not set; skipping the automated production deployment.')
    writeSummary('## Production deployment\n\nSkipped: `VERCEL_DEPLOY_HOOK_URL` is not configured.\n')
    return { status: 'skipped' }
  }
  if (!config.sha) {
    log('::warning::GITHUB_SHA is not set; the deployment cannot be matched to the pushed commit.')
  }

  const canVerify = Boolean(config.token && config.projectId)
  if (!canVerify) {
    log('::warning::VERCEL_TOKEN/VERCEL_PROJECT_ID are not set; the deployment is triggered but cannot be verified or rolled back.')
  }

  let rollbackTarget = null
  if (canVerify) {
    try {
      const deployments = await fetchProductionDeployments(config, { fetchImpl })
      rollbackTarget = selectRollbackTarget(deployments, config.sha)
      if (rollbackTarget) log(`Rollback target recorded: ${deploymentId(rollbackTarget)}`)
      else log('No previous production deployment is available for rollback.')
    } catch (error) {
      log(`::warning::Could not record a rollback target: ${error.message}`)
    }
  }

  let job
  try {
    job = await triggerDeployHook(config.hookUrl, { fetchImpl })
    log(`Production deploy hook accepted the request (job ${job.id || 'unknown'}, state ${job.state}).`)
  } catch (error) {
    log(`::error::${error.message}`)
    writeSummary(`## Production deployment\n\n**Failed before deployment**: ${error.message}\n`)
    return { status: 'failed', reason: error.message }
  }

  if (!canVerify) {
    writeSummary(`## Production deployment\n\nDeploy hook triggered (job ${job.id || 'unknown'}). Verification and rollback were skipped because \`VERCEL_TOKEN\`/\`VERCEL_PROJECT_ID\` are not set.\n`)
    return { status: 'triggered' }
  }

  const result = await pollForDeployment(config, { fetchImpl, sleep, now, timeoutMs, intervalMs, log })
  if (result.status === 'ready') {
    const deployment = result.deployment
    const url = deployment.url ? `https://${deployment.url}` : (deployment.inspectorUrl || '')
    log(`::notice::Production deployment ${deploymentId(deployment)} for ${config.sha.slice(0, 7)} is READY${url ? ` (${url})` : ''}.`)
    writeSummary(`## Production deployment\n\n✅ Deployment \`${deploymentId(deployment)}\` for commit \`${config.sha}\` reached **READY**.\n\n${url ? `URL: ${url}\n` : ''}`)
    return { status: 'deployed', deployment }
  }

  log(`::error::Production deployment did not reach READY: ${result.reason}.`)
  let rollbackNote = 'No previous production deployment was available to roll back to.'
  if (rollbackTarget) {
    try {
      await requestRollback(config, deploymentId(rollbackTarget), { fetchImpl })
      rollbackNote = `Rolled production back to \`${deploymentId(rollbackTarget)}\`.`
      log(`::warning::${rollbackNote}`)
    } catch (error) {
      rollbackNote = `Rollback failed: ${error.message}`
      log(`::error::${rollbackNote}`)
    }
  }
  writeSummary(`## Production deployment\n\n❌ The deployment for commit \`${config.sha}\` did not become READY: ${result.reason}.\n\n${rollbackNote}\n`)
  return { status: 'failed', reason: result.reason, rolledBack: Boolean(rollbackTarget) }
}

const isEntry = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isEntry) {
  runProductionDeploy()
    .then((result) => {
      if (result.status === 'failed') process.exitCode = 1
    })
    .catch((error) => {
      console.error(`[deploy] ${error.message}`)
      process.exitCode = 1
    })
}
