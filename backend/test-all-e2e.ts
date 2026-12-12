// Aggregate end-to-end entry point for the signalling backend.
//
// Runs every backend E2E suite in sequence, each in its own child process, and
// exits non-zero if any of them fail. This is the single command CI (and a
// developer) runs to exercise the whole calling stack: the raw-frame signalling
// smoke test (test-signaling.ts) and the two-peer client-adapter integration
// test (test-call-e2e.ts).
//
// Each suite boots its own server on an ephemeral port and tears it down, and
// both set process-level configuration before their own imports load — so they
// cannot share a process. Hence one child per suite (the same `tsx <file>`
// invocation npm would use) rather than in-process imports.
//
// Run with: npm run e2e:all (tsx test-all-e2e.ts).

import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

interface Suite {
  name: string
  file: string
}

// The suites are independent, so the order only affects the log's readability.
const SUITES: Suite[] = [
  { name: 'signalling smoke', file: 'test-signaling.ts' },
  { name: 'two-peer call', file: 'test-call-e2e.ts' },
]

// A hung suite must not wedge the whole gate; each is given an upper bound far
// above its own internal wait durations (a few seconds each).
const SUITE_TIMEOUT_MS = 180_000

const here = dirname(fileURLToPath(import.meta.url))
// Resolve the locally installed tsx CLI so the child runs TypeScript the exact
// way `tsx <file>` does, without depending on the working directory or a global
// install.
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli')

interface Outcome extends Suite {
  ok: boolean
  detail: string
}

function runSuite(suite: Suite): Outcome {
  const result = spawnSync(process.execPath, [tsxCli, suite.file], {
    cwd: here,
    env: process.env,
    stdio: 'inherit',
    timeout: SUITE_TIMEOUT_MS,
  })

  if (result.error) {
    const timedOut = (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT'
    return {
      ...suite,
      ok: false,
      detail: timedOut ? `timed out after ${SUITE_TIMEOUT_MS}ms` : result.error.message,
    }
  }
  if (result.signal) {
    return { ...suite, ok: false, detail: `terminated by signal ${result.signal}` }
  }
  return { ...suite, ok: result.status === 0, detail: `exit code ${result.status}` }
}

function main(): void {
  console.log(`Running ${SUITES.length} backend E2E suite(s)...\n`)
  const outcomes = SUITES.map(runSuite)

  console.log('\nBackend E2E summary:')
  for (const outcome of outcomes) {
    const status = outcome.ok ? 'PASS' : 'FAIL'
    console.log(`  ${status}  ${outcome.name} (${outcome.file}) — ${outcome.detail}`)
  }

  const failed = outcomes.filter((outcome) => !outcome.ok)
  if (failed.length > 0) {
    console.error(`\n${failed.length} of ${outcomes.length} backend E2E suite(s) failed.`)
    process.exitCode = 1
    return
  }
  console.log(`\nAll ${outcomes.length} backend E2E suite(s) passed.`)
}

main()
