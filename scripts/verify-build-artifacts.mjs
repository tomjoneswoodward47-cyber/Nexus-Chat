#!/usr/bin/env node
// Confirms the production build produced by `npm run build` is complete and safe
// to ship, before the deploy job promotes it. It checks the HTML entry, the
// hashed JS/CSS bundles, that the Supabase client target was actually injected at
// build time, and that no server-only secret leaked into the browser bundle.
//
// Run from the workspace root by .github/workflows/deploy-production.yml:
//   node scripts/verify-build-artifacts.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(rootDir, 'dist')
const assetsDir = path.join(distDir, 'assets')

const failures = []
const check = (condition, message) => {
  if (!condition) failures.push(message)
}

function readIfExists(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null
}

const indexHtml = readIfExists(path.join(distDir, 'index.html'))
check(Boolean(indexHtml && indexHtml.trim()), 'dist/index.html is missing or empty')

const assetNames = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : []
const scriptAssets = assetNames.filter((name) => name.endsWith('.js'))
const styleAssets = assetNames.filter((name) => name.endsWith('.css'))
check(scriptAssets.length > 0, 'no hashed JavaScript bundle was emitted under dist/assets')
check(styleAssets.length > 0, 'no hashed stylesheet was emitted under dist/assets')

if (indexHtml) {
  check(/src="[^"]*\/assets\/[^"]+\.js"/.test(indexHtml), 'dist/index.html does not reference a hashed JavaScript bundle')
  check(/href="[^"]*\/assets\/[^"]+\.css"/.test(indexHtml), 'dist/index.html does not reference a hashed stylesheet')
}

const bundleText = scriptAssets
  .map((name) => readIfExists(path.join(assetsDir, name)) || '')
  .join('\n')

// The browser Supabase client target is injected at build time (vite.config.js
// `define`). A bundle without it would ship a client that cannot reach the
// database, so the environment input is a hard requirement of a real build.
check(
  /https:\/\/[a-z0-9-]+\.supabase\.(?:co|in)/i.test(bundleText),
  'the built bundle does not embed a Supabase URL; set the VITE_SUPABASE_URL (and VITE_SUPABASE_ANON_KEY) repository variables before deploying',
)

// Server-only secrets must never reach the browser bundle.
check(!/service_role/.test(bundleText), 'the built bundle references the service-role role')
const serviceRole = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
if (serviceRole) {
  check(!bundleText.includes(serviceRole), 'the built bundle contains the service-role key value')
}

if (failures.length) {
  console.error('[verify-build] Production build verification failed:')
  for (const failure of failures) console.error(` - ${failure}`)
  process.exitCode = 1
} else {
  console.log(`[verify-build] Verified ${scriptAssets.length} script bundle(s) and ${styleAssets.length} stylesheet(s); Supabase target embedded; no server secrets present.`)
}
