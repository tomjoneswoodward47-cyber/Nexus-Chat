import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const exists = (rel) => fs.existsSync(path.join(root, rel))

// ---- Signing tooling -------------------------------------------------------

test('the signing helper prints a SHA-256 fingerprint for the Packages flow', () => {
  assert.ok(exists('scripts/signing-info.ps1'), 'scripts/signing-info.ps1 is missing')
  const script = read('scripts/signing-info.ps1')
  assert.match(script, /keytool/)
  assert.match(script, /SHA256:/)
  assert.match(script, /Packages/)
  assert.match(script, /-genkeypair/)
})

test('the local release helper builds the APK and writes a .sha256 checksum', () => {
  assert.ok(exists('scripts/release-apk.ps1'), 'scripts/release-apk.ps1 is missing')
  const script = read('scripts/release-apk.ps1')
  assert.match(script, /assembleGmsRelease/)
  assert.match(script, /Get-FileHash\s+-Algorithm\s+SHA256/)
  assert.match(script, /\.sha256/)
})

// ---- Gradle wiring ---------------------------------------------------------

test('the release build reads signing from properties or environment variables', () => {
  const gradle = read('android/app/build.gradle')
  assert.match(gradle, /releaseKeystorePropertiesFile\.exists\(\)/)
  assert.match(gradle, /ANDROID_KEYSTORE_PASSWORD/)
  assert.match(gradle, /else if \(hasEnvSigning\)/)
  assert.match(gradle, /debuggable false/)
})

test('ADI registration is packaged only when explicitly enabled', () => {
  const gradle = read('android/app/build.gradle')
  assert.match(gradle, /adiRegistrationEnabled/)
  assert.match(gradle, /adi-registration\.properties/)
  assert.match(gradle, /ANDROID_ADI_REGISTRATION/)
  assert.match(gradle, /assets\.exclude 'adi-registration\.properties'/)

  const gitignore = read('.gitignore')
  assert.match(gitignore, /adi-registration\.properties/)
})

// ---- Release workflow ------------------------------------------------------

test('the tag workflow decodes the keystore, builds, checksums and always cleans up', () => {
  const workflow = read('.github/workflows/release-apk.yml')
  assert.match(workflow, /tags:\s*\n\s*-\s*'v\*'/)
  assert.match(workflow, /ANDROID_KEYSTORE_BASE64/)
  assert.match(workflow, /assembleGmsRelease/)
  assert.match(workflow, /sha256sum/)
  assert.match(workflow, /if: always\(\)/)
  assert.match(workflow, /gh release (create|upload)/)
})

// ---- UI surfaces -----------------------------------------------------------

test('the download page offers only the live release card', () => {
  const page = read('src/pages/DownloadPage.jsx')
  assert.match(page, /ApkDownloadMachine/)
  // No store shortcut, mirror list or Apple/iPhone alternative remains, and
  // nothing opens an external page.
  assert.doesNotMatch(page, /DownloadDropdown|DownloadVerifyCard|DownloadMirrors/)
  assert.doesNotMatch(page, /window\.open/)

  // The removed download-option surfaces are gone entirely.
  assert.equal(exists('src/components/DownloadDropdown.jsx'), false)
  assert.equal(exists('src/components/DownloadVerifyCard.jsx'), false)
  assert.equal(exists('src/components/chat/settings/DownloadMirrorsSettings.jsx'), false)
})

test('the settings page no longer offers a download or mirror shortcut', () => {
  const settings = read('src/pages/SettingsPage.jsx')
  assert.doesNotMatch(settings, /DownloadMirrorsSettings/)
  assert.doesNotMatch(settings, /Download & mirrors/)
  assert.doesNotMatch(settings, /window\.open/)
})

// ---- F-Droid / IzzyOnDroid metadata ----------------------------------------

test('the F-Droid / IzzyOnDroid fastlane metadata is present and within limits', () => {
  const base = 'fastlane/metadata/android/en-US'
  for (const rel of [
    `${base}/title.txt`,
    `${base}/short_description.txt`,
    `${base}/full_description.txt`,
    `${base}/changelogs/1.txt`,
  ]) {
    assert.ok(exists(rel), `${rel} is missing`)
  }

  const title = read(`${base}/title.txt`).trim()
  assert.ok(title.length > 0 && title.length <= 30, 'the title must be 1-30 characters')

  const short = read(`${base}/short_description.txt`).trim()
  assert.ok(short.length > 0 && short.length <= 80, 'the short description must be 1-80 characters')
})

// ---- Chat header -----------------------------------------------------------

test('the chat header no longer offers a conversation search button', () => {
  const view = read('src/components/chat/ChatView.jsx')
  assert.doesNotMatch(view, /Search conversation/)
  assert.doesNotMatch(view, /showSearch/)
})
