# Release signing security — Nexus Chat (Android)

Everything an operator needs to generate, store, and rotate the Android release
key, and to wire it into the tag-triggered release pipeline. App:
**Nexus Chat** · applicationId `com.nexus.chat.app` · repo
`tomjoneswoodward47-cyber/Nexus-Chat`.

> **Read this first.** The Android release key is the app's identity. If it is
> lost, you can never publish an update to the same install base unless you
> enrolled in **Play App Signing**. If it is leaked, anyone can sign a malicious
> build that Android accepts as an update over your app. Back it up offline and
> never commit it.

---

## 1. What already exists

| Item | Value |
| --- | --- |
| Keystore file | `android/app/nexus-release.keystore` (gitignored) |
| Key alias | `nexus-upload` |
| Store type | PKCS12 |
| Key / signature algorithm | RSA 2048-bit / SHA384withRSA |
| Validity | 10 000 days (~27 years, well past the Play 2033 minimum) |
| Distinguished name | `CN=Nexus Chat, OU=Mobile, O=Nexus Chat, L=London, ST=England, C=GB` |
| Passwords | 48-char random hex, stored only in `android/key.properties` (gitignored) |

See [docs/store-submission/signing.md](docs/store-submission/signing.md) for the
recorded build fingerprint and the iOS half of the signing story.

---

## 2. Generate a new keystore (only if starting fresh)

Run from the repo root. `keytool` ships with any JDK (e.g.
`$env:JAVA_HOME\bin\keytool.exe`). 10 000 days is ~27 years, comfortably past the
25-year floor and the Play 2033 minimum.

```bash
keytool -genkeypair -v \
  -keystore android/app/nexus-release.keystore \
  -storetype PKCS12 \
  -alias nexus-upload \
  -keyalg RSA -keysize 2048 -sigalg SHA384withRSA \
  -validity 10000 \
  -dname "CN=Nexus Chat, OU=Mobile, O=Nexus Chat, L=London, ST=England, C=GB"
```

`keytool` prompts twice for the store password and once for the key password. Use
a password manager to generate two long random secrets (the current setup uses
48-character hex) and type them in — do **not** pass passwords on the command
line, where they land in shell history and process listings.

### Android Studio alternative

1. **Build → Generate Signed Bundle / APK…** → **Android App Bundle** → Next.
2. **Create new…** under "Key store path", set the path to
   `android/app/nexus-release.keystore`, set a store password, key alias
   `nexus-upload`, key password, and a validity of **10000** days.
3. Fill the certificate fields (CN/OU/O/L/ST/C), choose **PKCS12**, and finish.
4. For local/CI parity, copy the chosen passwords into `android/key.properties`
   (section 3) rather than relying on the wizard.

---

## 3. Where the credentials live

`android/app/build.gradle` reads a gitignored `android/key.properties`:

```
storeFile=nexus-release.keystore
storeType=PKCS12
storePassword=<store password>
keyAlias=nexus-upload
keyPassword=<key password>
```

The build degrades gracefully: with no `key.properties` the release build stays
**unsigned** instead of failing to configure (so a contributor's clone still
builds). CI never relies on that fallback — it materialises both the keystore and
`key.properties` from secrets and deletes them afterwards.

### `.gitignore` rules (already enforced at the repo root)

```
android/key.properties   # passwords — never committed
*.keystore               # the release keystore
*.jks                    # alternate keystore extension
```

`android/.gitignore` additionally ignores `local.properties` (SDK path) and the
generated `app/src/main/assets/public` web bundle. Verify nothing sensitive is
tracked before every push:

```bash
git ls-files | grep -Ei 'keystore|\.jks|key\.properties'   # must print nothing
```

---

## 4. Back up offline

Store **all four** of these together, offline, in a password manager and an
encrypted offline copy (the order matters — a keystore without its passwords is
useless):

1. `android/app/nexus-release.keystore` (the binary).
2. The **store password**.
3. The **key alias** (`nexus-upload`).
4. The **key password**.

Recommended: enroll in **Play App Signing** (Play Console → Release → Setup →
App signing). Google then holds the *app signing* key and this keystore only
needs to sign uploads, which makes a lost upload key recoverable.

---

## 5. The `INSTALL_FAILED_UPDATE_INCOMPATIBLE` warning

Android only installs an update if it is signed by the **same key** as the
installed copy. If you generate a new keystore (or use a different alias) and try
to install over an existing build, the device/Play rejects it:

```
adb: failed to install app-release.apk:
  Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE:
  Package com.nexus.chat.app signatures do not match previously installed version]
```

**Every future release must reuse the exact same keystore, alias, and key
password.** There is no way to migrate an installed app to a new signing key
except by publishing through Play App Signing and rotating there. This is why the
keystore is backed up before the first release and treated as permanent.

If you are only testing locally and a mismatched build is expected, uninstall the
old copy first (`adb uninstall com.nexus.chat.app`). Never do this to a
production install path.

---

## 6. CI secrets

The release workflow
([.github/workflows/release-apk.yml](.github/workflows/release-apk.yml)) reads
four repository secrets under **Settings → Secrets and variables → Actions**:

| Secret | Contents |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | The keystore, Base64-encoded (single line) |
| `ANDROID_KEYSTORE_PASSWORD` | The store password |
| `ANDROID_KEY_ALIAS` | `nexus-upload` |
| `ANDROID_KEY_PASSWORD` | The key password |

Produce the Base64 value so it can be pasted as one line:

```powershell
# PowerShell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("android/app/nexus-release.keystore")) | Set-Clipboard
```

```bash
# bash / Git Bash
base64 -w 0 android/app/nexus-release.keystore
```

The workflow writes the keystore to `android/app/nexus-release.keystore` and the
passwords to `android/key.properties`, runs the release build, and then **removes
both in an `always()` step** so a failed or cancelled run still leaves no signing
material on the runner.

### Version-bump pull requests

A manual or admin-triggered ("Build App") run advances the checked-in version and
pushes it to a `release/app-v<version>` branch, then opens a pull request for it
with `gh pr create`. The workflow declares `pull-requests: write` for that. It
also needs a repository setting enabled, or the PR step only warns and you merge
from the branch instead:

**Settings → Actions → General → Workflow permissions →** tick
**"Allow GitHub Actions to create and approve pull requests"**, then **Save**.

---

## 7. Verify a build's signature

```powershell
# Print the signing certificate embedded in the AAB (Play upload)
& "$env:JAVA_HOME\bin\keytool.exe" -printcert -jarfile android\app\build\outputs\bundle\release\app-release.aab

# Verify an APK against the keystore
& "$env:JAVA_HOME\bin\apksigner.bat" verify --print-certs android\app\build\outputs\apk\release\app-release.apk
```

The printed SHA-256 must equal the keystore's own fingerprint:

```powershell
& "$env:JAVA_HOME\bin\keytool.exe" -list -v -keystore android\app\nexus-release.keystore -alias nexus-upload
```

---

## 8. Checklist

| # | Item | Status |
| --- | --- | --- |
| 1 | Release keystore generated, alias `nexus-upload`, 10 000-day validity | ✅ |
| 2 | `android/key.properties` created and gitignored | ✅ |
| 3 | `.gitignore` blocks `*.keystore`, `*.jks`, `android/key.properties` | ✅ |
| 4 | `signingConfigs.release` wired; `debuggable false` pinned on release | ✅ |
| 5 | CI secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | **manual — GitHub Settings** |
| 6 | Play App Signing enrolled | **manual — Play Console** |
| 7 | Keystore + passwords backed up offline | **manual — do this now** |
| 8 | "Allow GitHub Actions to create and approve pull requests" enabled | ✅ |
