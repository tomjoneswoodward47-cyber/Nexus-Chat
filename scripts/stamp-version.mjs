#!/usr/bin/env node
// One place to advance the app version: keeps every surface that reports the
// version in lock-step with the release, so the website, the native shell and
// the signed APK never drift. Called by the release workflow's "Build App" path
// after the version has been derived, and safe to run locally before a manual
// build:
//
//   node scripts/stamp-version.mjs <version> [versionCode]
//
// Each file is written only when its contents actually change, so the command
// is idempotent and leaves no noise in a diff:
//   package.json             "version"          the web fallback version
//   package-lock.json        root "version"     keeps the lockfile in step
//   .env.production          VITE_APP_VERSION   local production web build
//   .env.production.local    VITE_APP_VERSION   local override, when present
//   android/app/build.gradle versionName / versionCode checked-in defaults

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const VERSION_PATTERN = /^\d+\.\d+\.\d+$/

function replaceRequired(source, pattern, replacement, label) {
  if (!pattern.test(source)) throw new Error(`Could not find ${label}.`)
  return source.replace(pattern, replacement)
}

export function stampPackageJson(source, version) {
  return replaceRequired(source, /("version"\s*:\s*")[^"]*(")/, `$1${version}$2`, 'the package.json version')
}

// Only the two root occurrences — the top-level object and packages[""] — are
// touched; dependency versions further down the file are left alone.
export function stampPackageLock(source, version) {
  let seen = 0
  return source.replace(/^(\s*"version":\s*")[^"]*(")/gm, (match, prefix, suffix) => {
    if (seen >= 2) return match
    seen += 1
    return `${prefix}${version}${suffix}`
  })
}

export function stampEnvFile(source, version) {
  if (/^VITE_APP_VERSION=/m.test(source)) {
    return source.replace(/^VITE_APP_VERSION=.*$/m, `VITE_APP_VERSION=${version}`)
  }
  const base = source && !source.endsWith('\n') ? `${source}\n` : source
  return `${base}VITE_APP_VERSION=${version}\n`
}

// The Gradle file resolves the version as env -> -Pproperty -> checked-in
// default. Only the two defaults are rewritten; the env/property branches stay.
export function stampBuildGradle(source, version, versionCode) {
  const withCode = replaceRequired(
    source,
    /(\?: ')\d+('\)\.toString\(\)\.toInteger\(\))/,
    `$1${versionCode}$2`,
    'the Gradle versionCode default',
  )
  return replaceRequired(
    withCode,
    /(\?: ')[^']*('\)\.toString\(\))$/m,
    `$1${version}$2`,
    'the Gradle versionName default',
  )
}

// Update every version surface under `root`. Returns the files that changed.
export function stampVersion({ root, version, versionCode } = {}) {
  if (!VERSION_PATTERN.test(String(version || ''))) {
    throw new Error(`"${version}" is not a semantic version such as 1.2.3.`)
  }
  const code = versionCode === undefined || versionCode === null || versionCode === ''
    ? null
    : String(versionCode)
  if (code !== null && !/^\d+$/.test(code)) {
    throw new Error(`"${versionCode}" is not a valid versionCode.`)
  }

  const targets = [
    ['package.json', (source) => stampPackageJson(source, version)],
    ['package-lock.json', (source) => stampPackageLock(source, version)],
    ['.env.production', (source) => stampEnvFile(source, version)],
    ['.env.production.local', (source) => stampEnvFile(source, version)],
  ]
  if (code !== null) {
    targets.push(['android/app/build.gradle', (source) => stampBuildGradle(source, version, code)])
  }

  const changed = []
  for (const [name, transform] of targets) {
    const path = join(root, name)
    if (!existsSync(path)) continue
    const current = readFileSync(path, 'utf8')
    const next = transform(current)
    if (next !== current) {
      writeFileSync(path, next)
      changed.push(name)
    }
  }
  return changed
}

const invokedDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  const [version, versionCode] = process.argv.slice(2)
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  try {
    const changed = stampVersion({ root, version, versionCode })
    if (changed.length) {
      console.log(`Stamped ${version} into ${changed.join(', ')}`)
    } else {
      console.log(`Already at ${version}; nothing to change.`)
    }
  } catch (error) {
    console.error(`stamp-version: ${error.message}`)
    process.exit(1)
  }
}
