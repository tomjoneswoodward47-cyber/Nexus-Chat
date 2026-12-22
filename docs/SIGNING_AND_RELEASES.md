# Signing & Releases — Nexus Chat (Android)

The operator guide for the **zero-cost, store-independent** APK pipeline: generate
and back up the release keystore, wire it into GitHub Actions, and publish a signed
APK + SHA-256 to a GitHub Release on every `v*` tag.

App: **Nexus Chat** · applicationId `com.nexus.chat.app` · repo
`tomjoneswoodward47-cyber/Nexus-Chat`.

> **Read this first.** The release key *is* the app's identity. Lose it and you can
> never ship an update to an existing install base (unless you enrolled in Play App
> Signing). Leak it and anyone can sign a build Android accepts as an update over
> yours. **Back it up offline and never commit it.**

This file is the release-pipeline companion to [SECURITY_SIGNING.md](../SECURITY_SIGNING.md)
(key material, certificate detail, the `INSTALL_FAILED_UPDATE_INCOMPATIBLE` warning).

---

## 0. The pipeline at a glance

```
git push origin v1.0.0
        │
        ▼
.github/workflows/release-apk.yml
  1. JDK 21 + Gradle cache, Android SDK (android-36, build-tools 35.0.0)
  2. npm ci → npm run build → npx cap sync android
  3. decode ANDROID_KEYSTORE_BASE64 → android/app/nexus-release.keystore
  4. write android/key.properties from the three password secrets
  5. ./gradlew assembleGmsRelease   (signed APK)
  6. sha256sum → nexus-chat-v1.0.0.apk.sha256
  7. if: always() → delete the keystore and key.properties
  8. gh release create/upload → APK + .sha256 attached to the Release
```

The browser then downloads through the Vercel streaming proxy
(`api/apk/[...path].js` → `server/apk/stream.js`), which reads the release via
`server/apk/latest.js` — see
[Part 2 in the download docs](#related) below.

---

## 1. Generate the keystore

Run from the repo root. `keytool` ships with any JDK (e.g.
`"$env:JAVA_HOME\bin\keytool.exe"`). 10 000 days is ~27 years — comfortably past
the 25-year floor and the Play 2033 minimum. The `.jks` extension is shown; the
repository's committed default is `android/app/nexus-release.keystore`, and the
`.gitignore` covers **both** `*.jks` and `*.keystore`.

```bash
keytool -genkeypair -v \
  -keystore android/app/nexus-release.jks \
  -storetype PKCS12 \
  -alias nexus-upload \
  -keyalg RSA -keysize 2048 -sigalg SHA384withRSA \
  -validity 10000 \
  -dname "CN=Nexus Chat, OU=Mobile, O=Nexus Chat, L=London, ST=England, C=GB"
```

`keytool` prompts twice for the store password and once for the key password.
Generate two long random secrets (the current setup uses 48-character hex) and
type them in — **do not** pass passwords on the command line, where they land in
shell history and process listings.

`android/app/build.gradle` reads a gitignored `android/key.properties`:

```
storeFile=nexus-release.jks
storeType=PKCS12
storePassword=<store password>
keyAlias=nexus-upload
keyPassword=<key password>
```

The build degrades gracefully: with no `key.properties` the release build stays
**unsigned** instead of failing to configure (so a contributor's clone still
builds). CI never relies on that fallback.

---

## 2. Base64-encode the keystore for GitHub Secrets

The workflow decodes `ANDROID_KEYSTORE_BASE64` into the keystore file. Produce a
single-line value so it can be pasted into the secret field:

```powershell
# PowerShell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("android/app/nexus-release.jks")) | Set-Clipboard
```

```bash
# bash / Git Bash
base64 -w 0 android/app/nexus-release.jks
```

Paste the output into **Settings → Secrets and variables → Actions →
`ANDROID_KEYSTORE_BASE64`**.

---

## 3. Print the keystore's SHA-256 fingerprint

The fingerprint proves a published APK was signed by this exact key. Print it
with:

```powershell
& "$env:JAVA_HOME\bin\keytool.exe" -list -v `
  -keystore android\app\nexus-release.jks -alias nexus-upload
```

```bash
"${JAVA_HOME}/bin/keytool" -list -v \
  -keystore android/app/nexus-release.jks -alias nexus-upload
```

Read the `SHA256:` line under `Certificate fingerprints`. To confirm an APK matches
that key:

```powershell
& "$env:JAVA_HOME\bin\apksigner.bat" verify --print-certs `
  android\app\build\outputs\apk\gms\release\app-gms-release.apk
```

---

## 4. GitHub Actions Secrets

Set these under **Settings → Secrets and variables → Actions**:

| Secret | Contents |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | The keystore, Base64-encoded (one line, from §2) |
| `ANDROID_KEYSTORE_PASSWORD` | The store password |
| `ANDROID_KEY_ALIAS` | `nexus-upload` |
| `ANDROID_KEY_PASSWORD` | The key password |

The workflow writes the keystore to `android/app/nexus-release*.keystore` and the
passwords to `android/key.properties`, runs `assembleGmsRelease` (and the
Firebase-free `assembleFossRelease` for F-Droid parity), then **removes both in an
`if: always()` step** so a failed or cancelled run still leaves no signing material
on the runner.

The environment-variable fallback in Gradle accepts the keystore path as
`ANDROID_KEYSTORE_PATH` (canonical) or `ANDROID_KEYSTORE_FILE` (alias), plus
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` and an
optional `ANDROID_KEYSTORE_TYPE` (default `PKCS12`). `android/key.properties`
wins when both are present.

---

## 5. Back up offline (do this now)

Store **all four** of these together, offline, in a password manager **and** an
encrypted offline copy. The order matters — a keystore without its passwords is
useless:

1. `android/app/nexus-release.jks` (the binary).
2. The **store password**.
3. The **key alias** (`nexus-upload`).
4. The **key password**.

> If this bundle is lost, there is no recovery path for existing installs except
> Play App Signing. Recommended: enroll in **Play App Signing** so Google holds the
> *app signing* key and this keystore only needs to sign uploads.

Verify nothing sensitive is tracked before every push:

```bash
git ls-files | grep -Ei 'keystore|\.jks|key\.properties'   # must print nothing
```

---

## 6. Cut a release

```bash
git tag v1.0.0
git push origin v1.0.0
```

The workflow derives `versionName` from the tag and `versionCode` from the run
number (monotonic, collision-free), builds, signs, checksums and publishes. For a
build without publishing a Release, use **Actions → Release APK → Run workflow**
(`workflow_dispatch`).

---

## 7. Verify a release

- The workflow's **step summary** prints `versionName`, `versionCode` and the APK
  SHA-256.
- The release page has `nexus-chat-v1.0.0.apk` and `nexus-chat-v1.0.0.apk.sha256`.
- `sha256sum -c nexus-chat-v1.0.0.apk.sha256` passes on the downloaded file.

<a id="related"></a>
**Related:** the web download experience and its Vercel endpoints are documented
inline in `api/apk/[...path].js`, `server/apk/latest.js`, `server/apk/stream.js`
and `src/components/ApkDownloadMachine.jsx`.
