import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CAMERA_PLANS,
  buildVideoConstraintsForDevice,
  describeDeviceProfile,
  detectBrowser,
  detectDeviceProfile,
  detectFormFactor,
  detectHardwareTier,
  detectOS,
  detectWrapper,
  iosMajorVersion,
  modelKeyFor,
} from '../src/platform/deviceProfile.ts'

// Real-world user agents for the devices the app has to keep working on.
const UA_IPHONE_7_8_SE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1'
const UA_IPHONE_14 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1'
// iPadOS 13+ reports a desktop Macintosh user agent; only the touch count gives it away.
const UA_IPADOS_DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0 Safari/605.1.15'
const UA_ANDROID_WEBVIEW =
  'Mozilla/5.0 (Linux; Android 12; Pixel 5 Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/108.0.0.0 Mobile Safari/537.36'
const UA_ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36'
const UA_WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36'

// --------------------------------------------------------------- OS detection

test('detectOS recognises iPhone/iPod as iOS', () => {
  assert.equal(detectOS(UA_IPHONE_7_8_SE), 'ios')
  assert.equal(detectOS('Mozilla/5.0 (iPod touch; CPU iPhone OS 12_0 like Mac OS X) AppleWebKit/605.1.15'), 'ios')
})

test('detectOS recognises explicit iPad user agents as iPadOS', () => {
  assert.equal(detectOS('Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X) AppleWebKit/605.1.15'), 'ipados')
})

test('detectOS uses the touch tell for iPadOS 13+ desktop user agents', () => {
  // Desktop string, no touch -> a real Mac.
  assert.equal(detectOS(UA_IPADOS_DESKTOP, { maxTouchPoints: 0 }), 'other')
  // Desktop string, touch present -> an iPad in desktop mode.
  assert.equal(detectOS(UA_IPADOS_DESKTOP, { maxTouchPoints: 5 }), 'ipados')
  assert.equal(detectOS('', { platform: 'MacIntel', maxTouchPoints: 5 }), 'ipados')
})

test('detectOS falls back to android then other', () => {
  assert.equal(detectOS(UA_ANDROID_CHROME), 'android')
  assert.equal(detectOS(UA_WINDOWS_CHROME), 'other')
})

// --------------------------------------------------------- wrapper detection

test('detectWrapper separates native, webview and browser', () => {
  assert.equal(detectWrapper({ userAgent: UA_ANDROID_CHROME, isNative: true }), 'native')
  assert.equal(detectWrapper({ userAgent: UA_ANDROID_WEBVIEW }), 'webview')
  // Android WebView that only shows the "Version/x Chrome" token.
  assert.equal(
    detectWrapper({ userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-A505F) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/83.0.4103.106 Mobile Safari/537.36' }),
    'webview',
  )
  // iOS WKWebView keeps AppleWebKit but drops the trailing Safari token.
  assert.equal(
    detectWrapper({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' }),
    'webview',
  )
  assert.equal(detectWrapper({ userAgent: UA_IPHONE_7_8_SE }), 'browser')
  assert.equal(detectWrapper({ userAgent: UA_WINDOWS_CHROME }), 'browser')
})

test('detectBrowser labels the common families', () => {
  assert.equal(detectBrowser(UA_WINDOWS_CHROME), 'chrome')
  assert.equal(detectBrowser(UA_IPHONE_7_8_SE), 'safari')
  assert.equal(detectBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36 Edg/119.0.0.0'), 'edge')
  assert.equal(detectBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/96.0.4664.53'), 'chrome-ios')
  assert.equal(detectBrowser(''), 'unknown')
})

test('iosMajorVersion reads the reported OS version or returns 0', () => {
  assert.equal(iosMajorVersion(UA_IPHONE_7_8_SE), 15)
  assert.equal(iosMajorVersion(UA_IPHONE_14), 17)
  assert.equal(iosMajorVersion(UA_WINDOWS_CHROME), 0)
})

// --------------------------------------------------------------- form factor

test('detectFormFactor distinguishes phone, tablet and desktop', () => {
  assert.equal(detectFormFactor({ os: 'ios', screen: { width: 375, height: 667 } }), 'phone')
  assert.equal(detectFormFactor({ os: 'ipados', screen: { width: 1024, height: 1366 } }), 'tablet')
  assert.equal(detectFormFactor({ os: 'android', screen: { width: 1024, height: 768 }, maxTouchPoints: 10 }), 'tablet')
  assert.equal(detectFormFactor({ os: 'android', screen: { width: 412, height: 915 }, maxTouchPoints: 5 }), 'phone')
  assert.equal(detectFormFactor({ os: 'other', screen: { width: 1920, height: 1080 } }), 'desktop')
})

// ------------------------------------------------------------- hardware tier

test('legacy iPhones (7/8/SE) resolve to the conservative tier', () => {
  assert.equal(detectHardwareTier({ os: 'ios', screen: { width: 375, height: 667 }, iosMajor: 15 }), 'legacy')
  assert.equal(detectHardwareTier({ os: 'ios', screen: { width: 320, height: 568 }, iosMajor: 13 }), 'legacy')
  // 414x736 is the 5.5" Plus generation, still inside the legacy band.
  assert.equal(detectHardwareTier({ os: 'ios', screen: { width: 414, height: 736 }, iosMajor: 14 }), 'legacy')
})

test('an old iOS version alone is enough to force the conservative tier', () => {
  assert.equal(detectHardwareTier({ os: 'ios', screen: { width: 393, height: 852 }, iosMajor: 15 }), 'legacy')
})

test('modern iPhones resolve to standard or high', () => {
  assert.equal(detectHardwareTier({ os: 'ios', screen: { width: 393, height: 852 }, iosMajor: 17 }), 'high')
  assert.equal(detectHardwareTier({ os: 'ios', screen: { width: 390, height: 844 }, iosMajor: 16 }), 'high')
  assert.equal(detectHardwareTier({ os: 'ios', screen: { width: 375, height: 812 }, iosMajor: 16 }), 'standard')
})

test('android and desktop are judged on memory and cores', () => {
  assert.equal(detectHardwareTier({ os: 'android', screen: { width: 412, height: 915 }, deviceMemory: 1, hardwareConcurrency: 2 }), 'legacy')
  assert.equal(detectHardwareTier({ os: 'android', screen: { width: 412, height: 915 }, deviceMemory: 8, hardwareConcurrency: 8 }), 'high')
  assert.equal(detectHardwareTier({ os: 'other', screen: { width: 1920, height: 1080 }, deviceMemory: 4, hardwareConcurrency: 8 }), 'standard')
})

// ------------------------------------------------------------------ model key

test('modelKeyFor maps known iPhone screens to stable keys', () => {
  assert.equal(modelKeyFor({ os: 'ios', formFactor: 'phone', screen: { width: 375, height: 667 } }), 'iphone-7-8-se')
  assert.equal(modelKeyFor({ os: 'ios', formFactor: 'phone', screen: { width: 320, height: 568 } }), 'iphone-se-1')
  assert.equal(modelKeyFor({ os: 'ios', formFactor: 'phone', screen: { width: 393, height: 852 } }), 'iphone-14')
  assert.equal(modelKeyFor({ os: 'ios', formFactor: 'phone', screen: { width: 999, height: 1111 } }), 'iphone')
  assert.equal(modelKeyFor({ os: 'ipados', formFactor: 'tablet', screen: { width: 1024, height: 1366 } }), 'ipad')
  assert.equal(modelKeyFor({ os: 'android', formFactor: 'phone', screen: { width: 412, height: 915 } }), 'android')
  assert.equal(modelKeyFor({ os: 'other', formFactor: 'desktop', screen: { width: 1920, height: 1080 } }), 'desktop')
})

// ----------------------------------------------------------- full profile

test('an iPhone 7/8/SE profile is conservative and call-ready', () => {
  const profile = detectDeviceProfile({
    userAgent: UA_IPHONE_7_8_SE,
    platform: 'iPhone',
    maxTouchPoints: 5,
    screen: { width: 375, height: 667 },
    pixelRatio: 2,
    hasVibrate: true,
    hasWebRTC: true,
    hasGetUserMedia: true,
  })
  assert.equal(profile.os, 'ios')
  assert.equal(profile.formFactor, 'phone')
  assert.equal(profile.wrapper, 'browser')
  assert.equal(profile.hardwareTier, 'legacy')
  assert.equal(profile.isLegacy, true)
  assert.equal(profile.modelKey, 'iphone-7-8-se')
  assert.deepEqual(profile.camera, CAMERA_PLANS.legacy)
  assert.equal(profile.audioNeedsGesture, true)
  assert.equal(profile.haptics, 'browser')
  assert.deepEqual(profile.videoAttributes, { playsInline: true, muted: true, autoPlay: true })
  assert.deepEqual(profile.webRTC, { supported: true, hasGetUserMedia: true })
  assert.equal(profile.screen.dpr, 2)
})

test('a modern iPhone profile is high tier with 1280x720@30', () => {
  const profile = detectDeviceProfile({
    userAgent: UA_IPHONE_14,
    platform: 'iPhone',
    maxTouchPoints: 5,
    screen: { width: 393, height: 852 },
    hasWebRTC: true,
    hasGetUserMedia: true,
  })
  assert.equal(profile.hardwareTier, 'high')
  assert.equal(profile.isLegacy, false)
  assert.deepEqual(profile.camera, CAMERA_PLANS.high)
  assert.equal(profile.camera.width, 1280)
  assert.equal(profile.camera.frameRate, 30)
})

test('an iPadOS desktop user agent is recognised as a tablet', () => {
  const profile = detectDeviceProfile({
    userAgent: UA_IPADOS_DESKTOP,
    platform: 'MacIntel',
    maxTouchPoints: 5,
    screen: { width: 1024, height: 1366 },
    hasWebRTC: true,
    hasGetUserMedia: true,
  })
  assert.equal(profile.os, 'ipados')
  assert.equal(profile.formFactor, 'tablet')
  assert.equal(profile.modelKey, 'ipad')
  assert.equal(profile.audioNeedsGesture, true)
})

test('an Android WebView is detected with the right wrapper', () => {
  const profile = detectDeviceProfile({
    userAgent: UA_ANDROID_WEBVIEW,
    screen: { width: 393, height: 851 },
    deviceMemory: 4,
    hardwareConcurrency: 8,
    hasWebRTC: true,
    hasGetUserMedia: true,
  })
  assert.equal(profile.os, 'android')
  assert.equal(profile.wrapper, 'webview')
  assert.equal(profile.modelKey, 'android')
  assert.equal(profile.audioNeedsGesture, true)
  assert.equal(profile.hardwareTier, 'standard')
})

test('the native shell reports native haptics', () => {
  const profile = detectDeviceProfile({
    userAgent: UA_ANDROID_CHROME,
    screen: { width: 412, height: 915 },
    isNative: true,
    hasVibrate: true,
    hasWebRTC: true,
    hasGetUserMedia: true,
  })
  assert.equal(profile.wrapper, 'native')
  assert.equal(profile.haptics, 'native')
})

test('a desktop browser is neither gesture-gated nor haptic-capable', () => {
  const profile = detectDeviceProfile({
    userAgent: UA_WINDOWS_CHROME,
    screen: { width: 1920, height: 1080 },
    deviceMemory: 8,
    hardwareConcurrency: 8,
  })
  assert.equal(profile.os, 'other')
  assert.equal(profile.formFactor, 'desktop')
  assert.equal(profile.audioNeedsGesture, false)
  assert.equal(profile.haptics, 'none')
  assert.deepEqual(profile.webRTC, { supported: false, hasGetUserMedia: false })
})

// ------------------------------------------------- capture constraints

test('buildVideoConstraintsForDevice uses the tier plan with ideal + max', () => {
  const legacy = buildVideoConstraintsForDevice({ camera: CAMERA_PLANS.legacy }, { facingMode: 'environment' })
  assert.deepEqual(legacy, {
    facingMode: { ideal: 'environment' },
    width: { ideal: 640, max: 640 },
    height: { ideal: 480, max: 480 },
    frameRate: { ideal: 24, max: 24 },
  })
  const high = buildVideoConstraintsForDevice({ camera: CAMERA_PLANS.high })
  assert.equal(high.facingMode.ideal, 'user')
  assert.equal(high.width.ideal, 1280)
  assert.equal(high.frameRate.ideal, 30)
})

test('buildVideoConstraintsForDevice falls back to the standard plan', () => {
  const fallback = buildVideoConstraintsForDevice(null)
  assert.deepEqual(fallback, buildVideoConstraintsForDevice({ camera: CAMERA_PLANS.standard }))
})

// ---------------------------------------------------------------- summary

test('describeDeviceProfile produces a one-line trace summary', () => {
  const profile = detectDeviceProfile({
    userAgent: UA_IPHONE_7_8_SE,
    screen: { width: 375, height: 667 },
  })
  assert.equal(describeDeviceProfile(profile), 'iphone-7-8-se · ios · browser · legacy · 640x480@24')
})
