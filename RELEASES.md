# Releases

Nexus Chat is distributed to Android as a signed APK attached to a GitHub
Release. That release is the canonical, zero-cost download channel: the in-app
update checker polls it, the website download dropdown links to it, and the
free update client (Obtainium) can track the repo directly. No store account is
required.

## What every release contains

| Asset | Purpose |
| --- | --- |
| `nexus-chat-v<version>.apk` | Signed release APK. |
| `nexus-chat-v<version>.apk.sha256` | SHA-256 checksum in `sha256sum -c` form. |

The APK is produced by [`.github/workflows/release-apk.yml`](.github/workflows/release-apk.yml)
from a `v*` tag. The job signs with the keystore held in GitHub Actions secrets,
writes the checksum, uploads both as workflow artifacts **and** as Release
assets, and deletes the temporary keystore before the runner is released.

## Cutting a release

1. Make sure the default branch is green (`npm run lint`, the test suite, and
   `npm run build`).
2. Tag and push:

   ```sh
   git tag v1.0.0
   git push origin v1.0.0
   ```

3. The **Release APK** workflow runs. It derives the version from the tag
   (`v1.0.0` → `versionName` `1.0.0`) and sets `versionCode` from the workflow
   run number so successive uploads always increase.
4. When the run finishes, the signed APK and its `.sha256` are attached to the
   Release for that tag.

### Manual / dry run

Run the **Release APK** workflow from the Actions tab (`workflow_dispatch`) to
build the currently checked-out ref and download it as a workflow artifact
without publishing a Release.

## Verify a downloaded APK

```sh
# The checksum in the release listing must match the file you received.
sha256sum -c nexus-chat-v1.0.0.apk.sha256

# The signing certificate must be stable across every release.
apksigner verify --print-certs nexus-chat-v1.0.0.apk
```

On Windows PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 .\nexus-chat-v1.0.0.apk
```

## Release notes format

Write release notes as a Markdown body on the GitHub Release. This is the text
the in-app update dialog summarises, so keep it short and factual. The first
line is used as the dialog's summary.

```md
Nexus Chat 1.0.0

versionCode: 1

### Added
- Voice and video calling.

### Fixed
- Composer no longer overlaps the keyboard on small screens.
```

### F-Droid / IzzyOnDroid friendly notes

F-Droid and IzzyOnDroid read a per-version changelog file whose name is the
`versionCode`. Keep a matching file at
`fastlane/metadata/android/en-US/changelogs/<versionCode>.txt` (plain text, a
short bullet list, no Markdown headings) so a catalogue build can pick up the
same notes:

```
fastlane/metadata/android/en-US/changelogs/1.txt
```

### Obtainium

Obtainium can track this repository directly and install each new Release
automatically. The in-app **Download & mirrors** screen exposes an "Obtainium
(auto-updates)" entry that opens:

```
obtainium://add/https://github.com/tomjoneswoodward47-cyber/Nexus-Chat
```

### Other download sources

The download dropdown lists GitHub Releases first, then the official website
(`https://www.nexus-chat-world.com`), and finally any community catalogue or
mirror that an operator has configured. Each optional source appears only when
its environment variable is set to a real URL, so an unconfigured mirror is
hidden instead of shown as a dead link:

| Source | Variable |
| --- | --- |
| Uptodown | `VITE_UPTODOWN_URL` |
| Codeberg | `VITE_CODEBERG_URL` |
| SourceForge | `VITE_SOURCEFORGE_URL` |

### F-Droid and IzzyOnDroid

Nexus Chat's own code, like the rest of this repository, is MIT-licensed free
software. The Android shell ships two build flavours so it can be distributed
through catalogues with different dependency policies:

- **`gms`** — the default channel. Links Firebase Cloud Messaging
  (`com.google.firebase:firebase-messaging`) for incoming-call push. This is the
  APK published to GitHub Releases and the official website.
- **`foss`** — built with `./gradlew assembleFossRelease`. It compiles no Google
  Play Services or Firebase code and declares no Firebase entry point in its
  manifest, so it carries only free software. Incoming calls still arrive over
  the app's Centrifugo websocket while it runs; only background push is
  unavailable in this flavour.

The `foss` flavour is what makes F-Droid reachable: its inclusion policy names
Google Play Services and Firebase explicitly and expects upstream to offer a
FLOSS build that omits them, which is exactly what `foss` is. IzzyOnDroid
accepts either flavour — it tolerates proprietary components that are essential
to an app's core functionality, flagging them with the `NonFreeComp`
anti-feature; only trackers, ads and analytics are excluded outright.

Neither listing exists yet; submitting to either is an operator action. The
fastlane metadata both catalogues read is already prepared under
`fastlane/metadata/android/en-US/` (title, short and full descriptions, plus a
per-`versionCode` changelog), so a submission only needs the listing created and
the repository pointed at it. When one does, it is surfaced in the dropdown via
`VITE_FDROID_URL` or `VITE_IZZY_URL`.

## Version numbering

- `versionName` — the human-facing `MAJOR.MINOR.PATCH` from the git tag.
- `versionCode` — a positive integer that must increase on every upload to a
  given channel. The release workflow uses the GitHub Actions run number; a
  local build falls back to `ANDROID_VERSION_CODE` or the `versionCode`
  Gradle property (default `1`).

See [SECURITY_SIGNING.md](SECURITY_SIGNING.md) for the signing key. Every
release must reuse the exact same key, or devices will refuse the update with
`INSTALL_FAILED_UPDATE_INCOMPATIBLE`.
