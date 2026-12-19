// Deterministic device & capability profiler.
//
// `detectDeviceProfile()` turns a snapshot of the runtime environment into the
// single profile the calling stack needs: which OS and wrapper we are on, how
// strong the hardware is, what capture settings that hardware can actually run,
// whether audio needs a user gesture, and how this device can vibrate.
// Everything downstream (media constraints, `<video>` attributes, haptics)
// reads from this object, so the same device always resolves to the same
// behaviour. Detection is deliberately layered — user-agent *plus* touch count,
// platform, screen size and WebRTC support — rather than a single brittle
// string match, and iPadOS 13+ desktop-Safari user agents are handled by the
// documented touch heuristic.
//
// The module is dependency-free and reads only from the snapshot it is handed,
// so the logic is unit tested directly under Node with fixtures.

export type DeviceOS = 'ios' | 'ipados' | 'android' | 'other'
export type FormFactor = 'phone' | 'tablet' | 'desktop'
export type WrapperKind = 'native' | 'webview' | 'browser'
export type HardwareTier = 'legacy' | 'standard' | 'high'
export type HapticsKind = 'native' | 'browser' | 'none'

export interface DeviceSnapshot {
  userAgent?: string
  platform?: string
  maxTouchPoints?: number
  deviceMemory?: number
  hardwareConcurrency?: number
  screen?: { width?: number; height?: number }
  pixelRatio?: number
  isNative?: boolean
  hasVibrate?: boolean
  hasWebRTC?: boolean
  hasGetUserMedia?: boolean
}

export interface CameraPlan {
  tier: HardwareTier
  width: number
  height: number
  frameRate: number
}

export interface DeviceProfile {
  userAgent: string
  os: DeviceOS
  formFactor: FormFactor
  wrapper: WrapperKind
  browser: string
  hardwareTier: HardwareTier
  modelKey: string
  isLegacy: boolean
  iosMajor: number
  screen: { width: number; height: number; dpr: number }
  camera: CameraPlan
  videoAttributes: { playsInline: true; muted: true; autoPlay: true }
  audioNeedsGesture: boolean
  haptics: HapticsKind
  webRTC: { supported: boolean; hasGetUserMedia: boolean }
}

// Capture plans per hardware tier. The legacy plan is the conservative
// 640x480 @ 24fps mode that older/smaller iPhones (iPhone 7/7+, 8, SE) and
// low-RAM Androids can always run; the higher tiers stay inside the
// 640x480–1280x720 / 24–30fps envelope the app targets.
export const CAMERA_PLANS: Record<HardwareTier, CameraPlan> = {
  legacy: { tier: 'legacy', width: 640, height: 480, frameRate: 24 },
  standard: { tier: 'standard', width: 1280, height: 720, frameRate: 24 },
  high: { tier: 'high', width: 1280, height: 720, frameRate: 30 },
}

// iPhone screen sizes (CSS pixels, portrait) mapped to a stable model key. The
// 667–736 band is the 4.7"/5.5" generation the conservative profile targets.
const KNOWN_IPHONES: Array<{ key: string; shortest: number; longest: number }> = [
  { key: 'iphone-se-1', shortest: 320, longest: 568 },
  { key: 'iphone-7-8-se', shortest: 375, longest: 667 },
  { key: 'iphone-x', shortest: 375, longest: 812 },
  { key: 'iphone-12', shortest: 390, longest: 844 },
  { key: 'iphone-14', shortest: 393, longest: 852 },
  { key: 'iphone-11', shortest: 414, longest: 896 },
  { key: 'iphone-13-pro-max', shortest: 428, longest: 926 },
  { key: 'iphone-14-pro-max', shortest: 430, longest: 932 },
]

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** Resolves the platform from the user agent plus the touch/platform signals. */
export function detectOS(userAgent = '', { maxTouchPoints = 0, platform = '' } = {}): DeviceOS {
  const ua = asString(userAgent).toLowerCase()
  const plat = asString(platform).toLowerCase()
  if (/iphone|ipod/.test(ua)) return 'ios'
  if (/ipad/.test(ua)) return 'ipados'
  // iPadOS 13+ reports a desktop "Macintosh" user agent; the touch count is the
  // documented tell, so the string alone is never trusted.
  if (/(macintosh|mac os x)/.test(ua) && maxTouchPoints > 1) return 'ipados'
  if (plat === 'macintel' && maxTouchPoints > 1) return 'ipados'
  if (/android/.test(ua)) return 'android'
  return 'other'
}

/** Phone / tablet / desktop from the OS and the reported screen. */
export function detectFormFactor({ os = 'other', screen = {}, maxTouchPoints = 0 } = {}): FormFactor {
  const longest = Math.max(asNumber(screen.width), asNumber(screen.height))
  if (os === 'ipados') return longest >= 1024 ? 'tablet' : 'phone'
  if (os === 'ios') return 'phone'
  if (os === 'android') return longest >= 1024 && maxTouchPoints > 0 ? 'tablet' : 'phone'
  return 'desktop'
}

/** Native shell (Capacitor), a WebView, or a regular browser tab. */
export function detectWrapper({ userAgent = '', isNative = false } = {}): WrapperKind {
  if (isNative) return 'native'
  const ua = asString(userAgent)
  // Android WebView marks itself with "; wv)" and often the "Version/x Chrome"
  // token; an iOS WKWebView keeps the Safari tokens but drops the trailing
  // "Safari" identifier.
  if (/;\s*wv\)/.test(ua)) return 'webview'
  if (/android/i.test(ua) && /version\/[\d.]+/i.test(ua) && /chrome/i.test(ua)) return 'webview'
  if (/iphone|ipad|ipod/i.test(ua) && /applewebkit/i.test(ua) && !/safari/i.test(ua)) return 'webview'
  return 'browser'
}

/** A coarse browser family label, used for diagnostics and guidance copy. */
export function detectBrowser(userAgent = ''): string {
  const ua = asString(userAgent)
  if (/edg\//i.test(ua)) return 'edge'
  if (/opr\//i.test(ua) || /opera/i.test(ua)) return 'opera'
  if (/crios\//i.test(ua)) return 'chrome-ios'
  if (/fxios\//i.test(ua)) return 'firefox-ios'
  if (/firefox\//i.test(ua)) return 'firefox'
  if (/chrome\//i.test(ua)) return 'chrome'
  if (/safari\//i.test(ua)) return 'safari'
  return 'unknown'
}

/** The major iOS version from the user agent, or 0 when it is not reported. */
export function iosMajorVersion(userAgent = ''): number {
  const match = /OS (\d+)[_.]/.exec(asString(userAgent))
  return match ? Number(match[1]) : 0
}

/**
 * Hardware tier. iOS exposes neither RAM nor core count, so the display size
 * and the capped iOS version are the reliable tells there; Android and desktop
 * are judged on the reported memory and core count.
 */
export function detectHardwareTier({
  os = 'other',
  screen = {},
  deviceMemory = 0,
  hardwareConcurrency = 0,
  iosMajor = 0,
} = {}): HardwareTier {
  const longest = Math.max(asNumber(screen.width), asNumber(screen.height))
  if (os === 'ios' || os === 'ipados') {
    if (longest > 0 && longest <= 736) return 'legacy'
    if (iosMajor > 0 && iosMajor <= 15) return 'legacy'
    if (iosMajor >= 17 || longest >= 844) return 'high'
    return 'standard'
  }
  const memory = asNumber(deviceMemory)
  const cores = asNumber(hardwareConcurrency)
  if ((memory > 0 && memory <= 2) || (cores > 0 && cores <= 4)) return 'legacy'
  if (memory >= 8 && cores >= 8) return 'high'
  return 'standard'
}

/** A stable model key, so a device always reports the same identity. */
export function modelKeyFor({ os = 'other', formFactor = 'desktop', screen = {} } = {}): string {
  if (os === 'android') return 'android'
  if (os === 'ipados') return 'ipad'
  if (os === 'other') return formFactor === 'tablet' ? 'tablet' : 'desktop'
  const shortest = Math.min(asNumber(screen.width), asNumber(screen.height))
  const longest = Math.max(asNumber(screen.width), asNumber(screen.height))
  const match = KNOWN_IPHONES.find((model) => model.shortest === shortest && model.longest === longest)
  return match ? match.key : 'iphone'
}

/** The core profiler. Pure: same snapshot in, same profile out. */
export function detectDeviceProfile(snapshot: DeviceSnapshot = {}): DeviceProfile {
  const userAgent = asString(snapshot.userAgent)
  const maxTouchPoints = asNumber(snapshot.maxTouchPoints)
  const os = detectOS(userAgent, { maxTouchPoints, platform: snapshot.platform })
  const screen = { width: asNumber(snapshot.screen?.width), height: asNumber(snapshot.screen?.height) }
  const formFactor = detectFormFactor({ os, screen, maxTouchPoints })
  const wrapper = detectWrapper({ userAgent, isNative: snapshot.isNative === true })
  const iosMajor = os === 'ios' || os === 'ipados' ? iosMajorVersion(userAgent) : 0
  const hardwareTier = detectHardwareTier({
    os,
    screen,
    deviceMemory: snapshot.deviceMemory,
    hardwareConcurrency: snapshot.hardwareConcurrency,
    iosMajor,
  })
  const haptics: HapticsKind = snapshot.isNative === true
    ? 'native'
    : snapshot.hasVibrate === true ? 'browser' : 'none'

  return {
    userAgent,
    os,
    formFactor,
    wrapper,
    browser: detectBrowser(userAgent),
    hardwareTier,
    modelKey: modelKeyFor({ os, formFactor, screen }),
    isLegacy: hardwareTier === 'legacy',
    iosMajor,
    screen: { width: screen.width, height: screen.height, dpr: asNumber(snapshot.pixelRatio, 1) || 1 },
    camera: CAMERA_PLANS[hardwareTier],
    // iOS and Android only autoplay a muted, inline local preview; fixing these
    // here keeps every self-view element identical across the app.
    videoAttributes: { playsInline: true, muted: true, autoPlay: true },
    // A suspended AudioContext only resumes inside a user gesture on iOS Safari
    // and Chrome for Android, so those platforms must unlock on first touch.
    audioNeedsGesture: os === 'ios' || os === 'ipados' || os === 'android',
    haptics,
    webRTC: {
      supported: snapshot.hasWebRTC === true,
      hasGetUserMedia: snapshot.hasGetUserMedia === true,
    },
  }
}

/** Reads the current environment into a snapshot, guarded for non-browser hosts. */
export function readDeviceSnapshot(): DeviceSnapshot {
  const scope = globalThis as unknown as Record<string, any>
  const nav = scope.navigator
  const win = scope.window
  const screen = win?.screen || scope.screen
  const capacitor = win?.Capacitor || scope.Capacitor
  const isNative = Boolean(
    capacitor && typeof capacitor.isNativePlatform === 'function' && capacitor.isNativePlatform(),
  )
  return {
    userAgent: nav?.userAgent,
    platform: nav?.platform,
    maxTouchPoints: nav?.maxTouchPoints,
    deviceMemory: nav?.deviceMemory,
    hardwareConcurrency: nav?.hardwareConcurrency,
    screen: screen ? { width: screen.width, height: screen.height } : undefined,
    pixelRatio: win?.devicePixelRatio || scope.devicePixelRatio,
    isNative,
    hasVibrate: typeof nav?.vibrate === 'function',
    hasWebRTC: typeof scope.RTCPeerConnection === 'function',
    hasGetUserMedia: typeof nav?.mediaDevices?.getUserMedia === 'function',
  }
}

let cachedProfile: DeviceProfile | null = null

/**
 * The profile for this device, resolved once and reused. `refresh` forces a
 * re-read (used by the diagnostics surface); normal callers let it be cached.
 */
export function getDeviceProfile({ refresh = false } = {}): DeviceProfile {
  if (cachedProfile && !refresh) return cachedProfile
  cachedProfile = detectDeviceProfile(readDeviceSnapshot())
  return cachedProfile
}

/**
 * Video capture constraints for this device's tier, with the requested lens as
 * an `ideal` (so a device without that exact lens still returns a camera) and
 * the tier's resolution and frame rate as hard ceilings the hardware honours.
 */
export function buildVideoConstraintsForDevice(
  profile: Pick<DeviceProfile, 'camera'> | null | undefined,
  { facingMode = 'user' }: { facingMode?: string } = {},
) {
  const camera = profile?.camera || CAMERA_PLANS.standard
  return {
    facingMode: { ideal: facingMode },
    width: { ideal: camera.width, max: camera.width },
    height: { ideal: camera.height, max: camera.height },
    frameRate: { ideal: camera.frameRate, max: camera.frameRate },
  }
}

/** A one-line summary for the call trace, so a poor call is diagnosable. */
export function describeDeviceProfile(profile: DeviceProfile): string {
  const { modelKey, os, wrapper, hardwareTier, camera } = profile
  return `${modelKey} · ${os} · ${wrapper} · ${hardwareTier} · ${camera.width}x${camera.height}@${camera.frameRate}`
}
