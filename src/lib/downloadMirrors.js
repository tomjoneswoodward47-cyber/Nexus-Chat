// Download channels and mirror configuration for a zero-cost, store-independent
// Android distribution. Only channels that resolve to a real target are listed:
// an unconfigured mirror is omitted entirely, so the dropdown never shows a
// dead link.
//
// `import.meta.env` is injected by Vite and is undefined under a plain Node
// import (the unit tests), so fall back to an empty object.
const env = import.meta.env || {}

const trimmed = (value) => String(value ?? '').trim()

const isHttpUrl = (value) => /^https?:\/\/\S+$/i.test(trimmed(value))

// The public repo the release pipeline publishes to. Overridable for a fork.
export const GITHUB_REPO = /^[\w.-]+\/[\w.-]+$/.test(trimmed(env.VITE_APP_REPO))
  ? trimmed(env.VITE_APP_REPO)
  : 'tomjoneswoodward47-cyber/Nexus-Chat'

export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases/latest`

// The official website. Defaults to the production domain (overridable for a
// fork or a staging deployment via VITE_SITE_URL).
export const OFFICIAL_SITE_URL = isHttpUrl(env.VITE_SITE_URL)
  ? trimmed(env.VITE_SITE_URL)
  : 'https://www.nexus-chat-world.com'

// Short, plain instructions for installing a sideloaded APK. The "unknown
// sources" permission changed name per Android version, so both names appear.
export const SIDELOAD_STEPS = [
  'Tap the download option above and open the downloaded .apk file.',
  'If Android asks, allow your browser to "Install unknown apps" in Settings.',
  'Confirm the install. The SHA-256 in the download listing should match the file you received.',
  'Nexus Chat updates itself from GitHub Releases and can be re-added to Obtainium at any time.',
]

// Obtainium can track a GitHub repo directly. The custom scheme opens the app
// pre-filled; a browser without it simply ignores the navigation.
export function obtainiumLink(repoId = GITHUB_REPO) {
  return `obtainium://add/https://github.com/${repoId}`
}

// The channels shown for a platform. `android` is the primary target; `ios`
// only ever exposes the App Store listing.
export function listDownloadChannels(options = {}) {
  const { platform = 'android' } = options
  const { PLAY_STORE_URL, ANDROID_APK_URL, APP_STORE_URL } = appDownloadEnv()

  if (platform === 'ios') {
    const channels = []
    if (isHttpUrl(APP_STORE_URL)) {
      channels.push({
        id: 'app-store',
        label: 'Apple App Store',
        description: 'Official iPhone & iPad release.',
        url: trimmed(APP_STORE_URL),
      })
    }
    return channels
  }

  const channels = [
    {
      id: 'github',
      label: 'GitHub Releases (direct APK)',
      description: 'Signed release APK published by the tag pipeline, with a SHA-256 checksum.',
      url: GITHUB_RELEASES_URL,
    },
    {
      id: 'website',
      label: 'Official website',
      description: 'The official Nexus Chat site — downloads, release notes and support.',
      url: OFFICIAL_SITE_URL,
    },
  ]

  if (isHttpUrl(PLAY_STORE_URL)) {
    channels.push({
      id: 'play',
      label: 'Google Play',
      description: 'Official Android release with automatic updates.',
      url: trimmed(PLAY_STORE_URL),
    })
  }
  if (isHttpUrl(ANDROID_APK_URL)) {
    channels.push({
      id: 'apk',
      label: 'Direct APK download',
      description: 'Download the signed package straight from our storage.',
      url: trimmed(ANDROID_APK_URL),
    })
  }
  if (isHttpUrl(env.VITE_FDROID_URL)) {
    channels.push({
      id: 'fdroid',
      label: 'F-Droid',
      description: 'Free and open-source catalogue, verified from source.',
      url: trimmed(env.VITE_FDROID_URL),
    })
  }
  if (isHttpUrl(env.VITE_IZZY_URL)) {
    channels.push({
      id: 'izzy',
      label: 'IzzyOnDroid',
      description: 'Community F-Droid repository with faster release cadence.',
      url: trimmed(env.VITE_IZZY_URL),
    })
  }
  if (isHttpUrl(env.VITE_CODEBERG_URL)) {
    channels.push({
      id: 'codeberg',
      label: 'Codeberg mirror',
      description: 'Independent mirror of the source and releases.',
      url: trimmed(env.VITE_CODEBERG_URL),
    })
  }
  if (isHttpUrl(env.VITE_SOURCEFORGE_URL)) {
    channels.push({
      id: 'sourceforge',
      label: 'SourceForge mirror',
      description: 'Mirrored release downloads.',
      url: trimmed(env.VITE_SOURCEFORGE_URL),
    })
  }
  if (isHttpUrl(env.VITE_UPTODOWN_URL)) {
    channels.push({
      id: 'uptodown',
      label: 'Uptodown',
      description: 'Independent APK catalogue with version history.',
      url: trimmed(env.VITE_UPTODOWN_URL),
    })
  }

  // Obtainium tracks the GitHub repo directly; offered on Android only.
  channels.push({
    id: 'obtainium',
    label: 'Obtainium (auto-updates)',
    description: 'Track this GitHub repo and receive updates automatically.',
    url: obtainiumLink(),
    scheme: true,
  })

  return channels
}

// Kept in a function (not module constants) so the values are read lazily and
// the module stays import-safe under Node.
function appDownloadEnv() {
  return {
    PLAY_STORE_URL: env.VITE_PLAY_STORE_URL,
    ANDROID_APK_URL: env.VITE_ANDROID_APK_URL,
    APP_STORE_URL: env.VITE_APP_STORE_URL,
  }
}
