#!/usr/bin/env node
/**
 * Authenticated feed-interaction end-to-end check.
 *
 * The responsive audit (scripts/responsive-audit.mjs) only reaches public
 * routes. The feed's interactive surfaces — reacting, commenting and sharing —
 * live behind ProtectedRoute, so they need a signed-in session. This script
 * drives a real browser through those flows as the store-review demo member,
 * across the device/viewport matrix, and asserts the permission model.
 *
 * It is credential-gated and fails safe: when no demo credentials are present
 * (CI without secrets) the whole run is reported as SKIPPED and exits 0, so it
 * never blocks a pipeline that cannot authenticate.
 *
 * Member coverage (always, when credentials exist):
 *   - sign in, open the feed and render post cards
 *   - react with a quick reaction, then switch via the shared emoji picker
 *   - add, edit, reply to and delete a comment
 *   - own-comment permission (Edit/Delete, no Report) and absence of the
 *     admin moderation controls that a member must never see
 *   - share: copy link, every third-party destination, and a launched intent
 *
 * Admin coverage (opt-in) requires E2E_ADMIN_EMAIL + E2E_ADMIN_PASSWORD and an
 * authenticator code. Provide E2E_ADMIN_TOTP_SECRET for a challenge factor, or
 * let the run read the enrolled secret from the enrolment screen. Without admin
 * credentials the admin pass is SKIPPED with the reason.
 *
 * Credentials are read from, in order: E2E_EMAIL/E2E_PASSWORD, then the first
 * account in the gitignored .demo-accounts.local.json. Passwords are never
 * printed.
 *
 * Usage:
 *   npm run e2e:feed
 *
 * Serves dist/ on :4174 for the duration of the run. Set E2E_BASE_URL to point
 * at an already-running server instead. `npm run build` first so dist/ is
 * current.
 */

import { chromium } from 'playwright'
import { readFileSync, existsSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const PORT = process.env.E2E_PORT || '4174'
const BASE_URL = process.env.E2E_BASE_URL || `http://localhost:${PORT}`
const NAV_TIMEOUT = 30000
const STEP_TIMEOUT = 10000
// Unique per run so a comment left behind by a previous run is never mistaken
// for this run's comment.
const RUN_TAG = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

const VIEWPORTS = [
  { label: 'mobile-390', width: 390, height: 844 },
  { label: 'tablet-834', width: 834, height: 1112 },
  { label: 'desktop-1440', width: 1440, height: 900 },
]

const SHARE_TARGETS = ['X', 'Facebook', 'WhatsApp', 'Telegram', 'LinkedIn', 'Reddit', 'Email']

// ---- credential loading --------------------------------------------------

function loadMemberCredentials() {
  if (process.env.E2E_EMAIL && process.env.E2E_PASSWORD) {
    return { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD }
  }
  const path = `${ROOT}.demo-accounts.local.json`
  if (!existsSync(path)) return null
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    const account = (parsed.accounts || [])[0]
    if (account?.email && account?.password) return { email: account.email, password: account.password }
  } catch {
    // A malformed file is treated as "no credentials" — the run skips, it does
    // not fail.
  }
  return null
}

function loadAdminCredentials() {
  if (process.env.E2E_ADMIN_EMAIL && process.env.E2E_ADMIN_PASSWORD) {
    return {
      email: process.env.E2E_ADMIN_EMAIL,
      password: process.env.E2E_ADMIN_PASSWORD,
      totpSecret: process.env.E2E_ADMIN_TOTP_SECRET || '',
    }
  }
  return null
}

// ---- dependency-free TOTP (RFC 6238) for the admin MFA step --------------

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function base32Decode(input) {
  const clean = String(input || '').toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const bytes = []
  for (const char of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(char)
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

function totpCode(secret, at = Date.now()) {
  const counter = BigInt(Math.floor(at / 30000))
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(counter)
  const digest = createHmac('sha1', base32Decode(secret)).update(message).digest()
  const offset = digest[digest.length - 1] & 0x0f
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff)
  return String(binary % 1000000).padStart(6, '0')
}

// ---- static server hosting dist/ ----------------------------------------

let hostedServer = null

async function startServer() {
  if (process.env.E2E_BASE_URL) return
  if (!existsSync(`${ROOT}dist/index.html`)) {
    throw new Error('dist/index.html is missing — run `npm run build` before the E2E suite.')
  }
  const script = fileURLToPath(new URL('./serve-dist.mjs', import.meta.url))
  hostedServer = spawn(process.execPath, [script, PORT], { stdio: 'ignore' })
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(BASE_URL)
      if (response.ok) return
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`dist server did not become reachable at ${BASE_URL}`)
}

function stopServer() {
  if (hostedServer) hostedServer.kill()
}

// ---- step recorder -------------------------------------------------------

function makeRecorder() {
  const steps = []
  const run = async (name, fn) => {
    try {
      const detail = await fn()
      steps.push({ name, ok: true, detail: detail || '' })
      console.log(`      PASS  ${name}${detail ? `  ${detail}` : ''}`)
    } catch (error) {
      const message = (error?.message || String(error)).split('\n')[0]
      steps.push({ name, ok: false, detail: message })
      console.log(`      FAIL  ${name}  ${message}`)
    }
  }
  return { steps, run }
}

async function signIn(page, { emailField, passwordField, submit, email, password, land }) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT })
  if (emailField === '#admin-email') {
    await page.goto(`${BASE_URL}/admin/login`, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT })
  }
  await page.fill(emailField, email)
  await page.fill(passwordField, password)
  await page.getByRole('button', { name: submit }).click()
  try {
    await page.waitForURL((url) => url.pathname.startsWith(land), { timeout: NAV_TIMEOUT })
  } catch {
    const alert = await page.getByRole('alert').first().textContent().catch(() => null)
    throw new Error(alert ? `sign-in failed: ${alert.trim()}` : `sign-in timed out before reaching ${land}`)
  }
}

// ---- member scenario -----------------------------------------------------

async function runMemberScenario(page, creds) {
  const { steps, run } = makeRecorder()
  const commentText = `E2E comment ${RUN_TAG}`
  const editedText = `E2E edited ${RUN_TAG}`
  const replyText = `E2E reply ${RUN_TAG}`

  page.on('dialog', (dialog) => dialog.accept())

  await run('sign in as member', async () => {
    await signIn(page, {
      emailField: '#email',
      passwordField: '#password',
      submit: 'Sign in',
      email: creds.email,
      password: creds.password,
      land: '/app',
    })
    return creds.email
  })

  await run('open feed and render posts', async () => {
    await page.goto(`${BASE_URL}/app/feeds`, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT })
    await page.getByRole('heading', { name: 'Feed' }).waitFor({ timeout: NAV_TIMEOUT })
    await page.getByTestId('feed-post').first().waitFor({ timeout: NAV_TIMEOUT })
    return `${await page.getByTestId('feed-post').count()} post(s)`
  })

  await run('react with a quick reaction', async () => {
    const post = page.getByTestId('feed-post').first()
    const button = post.getByTestId('post-react')
    // Tapping the emoji a member already chose clears it, so pick a target that
    // differs from whatever is showing — this keeps repeat runs idempotent.
    const current = (await button.innerText()).trim()
    const target = current === '🔥' ? '🎉' : '🔥'
    await button.click()
    await post.getByRole('button', { name: target }).click()
    await post.getByTestId('post-react').filter({ hasText: target }).waitFor({ timeout: STEP_TIMEOUT })
    return `reacted ${target}`
  })

  await run('switch reaction via the shared picker', async () => {
    const post = page.getByTestId('feed-post').first()
    await post.getByTestId('post-react').click()
    await page.getByTitle('More reactions').click()
    await page.getByText('Select Reaction Emoji').waitFor({ timeout: STEP_TIMEOUT })
    await page.getByPlaceholder('Search emojis...').fill('dog')
    await page.getByRole('button', { name: '🐶' }).click()
    await post.getByTestId('post-react').filter({ hasText: '🐶' }).waitFor({ timeout: STEP_TIMEOUT })
  })

  await run('add a comment', async () => {
    await page.getByTestId('feed-post').first().getByTestId('post-comment').click()
    const modal = page.getByTestId('comments-modal')
    await modal.waitFor({ timeout: STEP_TIMEOUT })
    const input = modal.getByPlaceholder('Write a comment...')
    await input.fill(commentText)
    await input.press('Enter')
    await modal.getByText(commentText).waitFor({ timeout: STEP_TIMEOUT })
  })

  await run('edit the comment', async () => {
    const modal = page.getByTestId('comments-modal')
    const comment = modal.getByTestId('feed-comment').filter({ hasText: commentText }).first()
    await comment.getByTestId('comment-actions').first().getByRole('button', { name: 'Edit' }).click()
    await modal.getByTestId('comment-edit-input').fill(editedText)
    await modal.getByRole('button', { name: 'Save' }).click()
    const edited = modal.getByTestId('feed-comment').filter({ hasText: editedText }).first()
    await edited.waitFor({ timeout: STEP_TIMEOUT })
    await edited.getByText('(edited)').waitFor({ timeout: STEP_TIMEOUT })
  })

  await run('reply to the comment', async () => {
    const modal = page.getByTestId('comments-modal')
    const comment = modal.getByTestId('feed-comment').filter({ hasText: editedText }).first()
    await comment.getByTestId('comment-actions').first().getByRole('button', { name: /^Reply/ }).click()
    const replyInput = modal.getByPlaceholder(/^Reply to /)
    await replyInput.fill(replyText)
    await replyInput.press('Enter')
    await modal.getByText(replyText).waitFor({ timeout: STEP_TIMEOUT })
  })

  await run('member permissions on own comment', async () => {
    const modal = page.getByTestId('comments-modal')
    // Select the whole comment subtree by its edited text, then the comment's own
    // action row. A reply is nested inside the parent root, so scope to the first
    // action row (the parent's) rather than every descendant.
    const own = modal.getByTestId('feed-comment').filter({ hasText: editedText }).first()
    const ownActions = own.getByTestId('comment-actions').first()
    await ownActions.getByRole('button', { name: 'Edit' }).waitFor({ timeout: STEP_TIMEOUT })
    await ownActions.getByRole('button', { name: 'Delete' }).waitFor({ timeout: STEP_TIMEOUT })
    if (await ownActions.getByRole('button', { name: 'Report' }).count()) {
      throw new Error('own comment should not offer Report')
    }
    for (const action of ['Hide', 'Remove', 'Restore']) {
      if (await modal.getByRole('button', { name: action }).count()) {
        throw new Error(`a member must not see the "${action}" moderation control`)
      }
    }
  })

  await run('delete the comment', async () => {
    const modal = page.getByTestId('comments-modal')
    const own = modal.getByTestId('feed-comment').filter({ hasText: editedText }).first()
    await own.getByTestId('comment-actions').first().getByRole('button', { name: 'Delete' }).click()
    await modal.getByText(editedText).waitFor({ state: 'detached', timeout: STEP_TIMEOUT })
    await modal.getByTestId('comments-close').click()
    await modal.waitFor({ state: 'detached', timeout: STEP_TIMEOUT })
  })

  await run('open the share sheet', async () => {
    await page.getByTestId('feed-post').first().getByTestId('post-share').click()
    const shareModal = page.getByTestId('share-modal')
    await shareModal.waitFor({ timeout: STEP_TIMEOUT })
    await shareModal.getByText('Copy link').waitFor({ timeout: STEP_TIMEOUT })
    const missing = []
    for (const label of SHARE_TARGETS) {
      if (!(await shareModal.getByRole('button', { name: label, exact: true }).count())) missing.push(label)
    }
    if (missing.length) throw new Error(`missing share destination(s): ${missing.join(', ')}`)
  })

  await run('copy the share link', async () => {
    const shareModal = page.getByTestId('share-modal')
    await shareModal.getByRole('button', { name: 'Copy' }).click()
    await shareModal.getByTestId('share-notice').waitFor({ timeout: STEP_TIMEOUT })
  })

  await run('launch an external share intent', async () => {
    const shareModal = page.getByTestId('share-modal')
    await shareModal.getByRole('button', { name: 'X', exact: true }).click()
    await shareModal.getByTestId('share-notice').filter({ hasText: 'X' }).waitFor({ timeout: STEP_TIMEOUT })
    await shareModal.getByTestId('share-close').click()
    await shareModal.waitFor({ state: 'detached', timeout: STEP_TIMEOUT })
  })

  return steps
}

// ---- admin scenario ------------------------------------------------------

async function runAdminScenario(page, creds) {
  const { steps, run } = makeRecorder()

  await run('sign in as admin', async () => {
    await signIn(page, {
      emailField: '#admin-email',
      passwordField: '#admin-password',
      submit: 'Sign in to admin',
      email: creds.email,
      password: creds.password,
      // Either the MFA challenge or the dashboard can follow credentials.
      land: '/admin',
    })
    return creds.email
  })

  await run('satisfy the authenticator challenge', async () => {
    const codeInput = page.locator('#admin-mfa-code')
    try {
      await codeInput.waitFor({ timeout: STEP_TIMEOUT })
    } catch {
      throw new Error('no MFA prompt appeared — is this account MFA-enrolled?')
    }
    let secret = creds.totpSecret
    if (!secret) {
      const enrolled = page.locator('#admin-totp-secret')
      if (await enrolled.count()) secret = (await enrolled.inputValue()).trim()
    }
    if (!secret) throw new Error('set E2E_ADMIN_TOTP_SECRET (an enrolled factor cannot expose its secret)')
    await codeInput.fill(totpCode(secret))
    await page.getByRole('button', { name: /Verify and continue|Enable authenticator and continue/ }).click()
    await page.waitForURL((url) => url.pathname.startsWith('/admin/dashboard'), { timeout: NAV_TIMEOUT })
  })

  await run('admin sees moderation controls', async () => {
    await page.goto(`${BASE_URL}/app/feeds`, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT })
    await page.getByTestId('feed-post').first().waitFor({ timeout: NAV_TIMEOUT })
    await page.getByTestId('feed-post').first().getByRole('button', { name: 'Post options' }).click()
    const moderation = page.getByRole('button', { name: /Hide from feed|Remove post|Restore post/ })
    await moderation.first().waitFor({ timeout: STEP_TIMEOUT })
  })

  return steps
}

// ---- main ----------------------------------------------------------------

async function main() {
  const member = loadMemberCredentials()
  const admin = loadAdminCredentials()

  if (!member && !admin) {
    console.log('Feed interaction E2E: SKIPPED — no credentials found.')
    console.log('Set E2E_EMAIL/E2E_PASSWORD or create .demo-accounts.local.json (node scripts/create-demo-accounts.mjs).')
    return 0
  }

  await startServer()

  let failures = 0
  let passes = 0
  const browser = await chromium.launch({ headless: true })

  try {
    console.log(`\nFeed interaction E2E against ${BASE_URL}\n`)

    if (member) {
      console.log(`Member scenario (${member.email}) across ${VIEWPORTS.length} viewports:`)
      for (const viewport of VIEWPORTS) {
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          permissions: ['clipboard-read', 'clipboard-write'],
        })
        const page = await context.newPage()
        page.setDefaultTimeout(STEP_TIMEOUT)
        console.log(`  [${viewport.label}]`)
        try {
          const steps = await runMemberScenario(page, member)
          const failed = steps.filter((step) => !step.ok).length
          passes += steps.length - failed
          failures += failed
          console.log(`  [${viewport.label}] ${failed ? 'FAIL' : 'PASS'}`)
        } finally {
          await context.close()
        }
      }
    }

    if (admin) {
      console.log(`\nAdmin scenario (${admin.email}) on desktop-1440:`)
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        permissions: ['clipboard-read', 'clipboard-write'],
      })
      const page = await context.newPage()
      page.setDefaultTimeout(STEP_TIMEOUT)
      try {
        const steps = await runAdminScenario(page, admin)
        const failed = steps.filter((step) => !step.ok).length
        passes += steps.length - failed
        failures += failed
        console.log(`  [desktop-1440] ${failed ? 'FAIL' : 'PASS'}`)
      } finally {
        await context.close()
      }
    } else {
      console.log('\nAdmin scenario: SKIPPED — set E2E_ADMIN_EMAIL/E2E_ADMIN_PASSWORD to include it.')
    }
  } finally {
    await browser.close()
    stopServer()
  }

  console.log(`\nTotals: ${passes} check(s) passed, ${failures} failed`)
  return failures === 0 ? 0 : 1
}

const exitCode = await main()
process.exit(exitCode)
