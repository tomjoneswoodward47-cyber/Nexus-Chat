import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  applyCallAudioRoute,
  describeCallAudioRoute,
  isCallAudioRouteAvailable,
  isNativeCallAudioRouteAvailable,
  isWebCallAudioRouteAvailable,
  readCallSpeakerPreference,
  resetCallAudioRoute,
  resolveCallAudioSink,
  setCallSpeakerphone,
  writeCallSpeakerPreference,
} from '../src/lib/callAudioRoute.js'

function sourceOf(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

// Installs the browser Audio Output Devices API (HTMLMediaElement.setSinkId plus
// enumerateDevices) and a remote-audio element, returning handles for assertions
// and a restore() that puts the test-runner globals back exactly as they were.
function installFakeWebAudio(outputs) {
  const sinks = []
  class FakeMediaElement {
    constructor() { this.sinkId = '' }
    setSinkId(id) { sinks.push(id); this.sinkId = id; return Promise.resolve() }
  }
  const element = new FakeMediaElement()
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  globalThis.HTMLMediaElement = FakeMediaElement
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: { enumerateDevices: async () => outputs } },
    configurable: true,
    writable: true,
  })
  globalThis.document = { getElementById: () => element }
  return {
    element,
    sinks,
    restore() {
      if (globalThis.HTMLMediaElement === FakeMediaElement) delete globalThis.HTMLMediaElement
      delete globalThis.document
      if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor)
      else delete globalThis.navigator
    },
  }
}

test('speakerphone routing delegates to the native plugin', async () => {
  const previous = globalThis.Capacitor
  const calls = []
  const nativePlugin = {
    async setSpeakerphone(options) { calls.push(['setSpeakerphone', options]) },
    async reset() { calls.push(['reset']) },
  }
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    isPluginAvailable: (name) => name === 'CallAudioRoute',
    registerPlugin: (name) => name === 'CallAudioRoute' ? nativePlugin : null,
  }

  try {
    assert.equal(isCallAudioRouteAvailable(), true)
    await setCallSpeakerphone(true)
    await resetCallAudioRoute()
    assert.deepEqual(calls, [
      ['setSpeakerphone', { enabled: true, active: true }],
      ['reset'],
    ])
  } finally {
    if (previous === undefined) delete globalThis.Capacitor
    else globalThis.Capacitor = previous
  }
})

test('native route activation is deferred until an active call answer', async () => {
  const android = sourceOf('../android/app/src/main/java/com/nexus/chat/app/CallAudioRoutePlugin.java')
  const ios = sourceOf('../ios/App/App/CallAudioRoutePlugin.swift')
  const context = sourceOf('../src/lib/CallContext.jsx')
  assert.match(android, /if \(activateCommunication\)/)
  assert.match(ios, /if \(active\)/)
  assert.match(ios, /try session\.setCategory/)
  assert.match(context, /applyAudioRoute\(current\.speakerphone === true, \{ force: true, active: true \}\)/)
})

test('unsupported platforms fail explicitly instead of pretending to change routes', async () => {
  const previous = globalThis.Capacitor
  globalThis.Capacitor = {
    isNativePlatform: () => false,
    isPluginAvailable: () => false,
  }
  try {
    assert.equal(isCallAudioRouteAvailable(), false)
    await assert.rejects(setCallSpeakerphone(true), /not available on this device/)
    await resetCallAudioRoute()
  } finally {
    if (previous !== undefined) globalThis.Capacitor = previous
  }
})

test('the speaker route preference is persisted and restored', () => {
  const previous = globalThis.localStorage
  const store = new Map()
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
  }
  try {
    // No saved choice yet defaults to the earpiece.
    assert.equal(readCallSpeakerPreference(), false)

    assert.equal(writeCallSpeakerPreference(true), true)
    assert.equal(readCallSpeakerPreference(), true)

    assert.equal(writeCallSpeakerPreference(false), false)
    assert.equal(readCallSpeakerPreference(), false)
  } finally {
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})

test('a missing storage backend never throws or fabricates a preference', () => {
  const previous = globalThis.localStorage
  delete globalThis.localStorage
  try {
    assert.equal(readCallSpeakerPreference(), false)
    assert.equal(writeCallSpeakerPreference(true), true)
  } finally {
    if (previous !== undefined) globalThis.localStorage = previous
  }
})

test('the call context applies the route once and re-asserts it when media starts', () => {
  const context = sourceOf('../src/lib/CallContext.jsx')
  // Every route change goes through one helper that remembers the last applied
  // route, so the live audio session is not reconfigured redundantly — repeated
  // re-configuration deactivates/reactivates the session and drops the audio.
  assert.ok(context.includes('const applyAudioRoute = useCallback'))
  assert.ok(context.includes('const appliedRouteRef = useRef(null)'))
  assert.ok(context.includes('if (!force && appliedRouteRef.current === next) return'))
  // Remote audio starting is when the platform finalises its session, so the
  // route is force re-asserted at that point.
  assert.ok(context.includes('applyAudioRoute(activeCall.speakerphone === true, { force: true })'))
  // The remote audio element is a stable, auto-playing output that is kept at
  // full scale so loudspeaker and earpiece stay level-matched with no gaps.
  assert.ok(/<audio id=\{AUDIO_ELEMENT_ID\} autoPlay \/>/.test(context))
  assert.ok(context.includes('audio.volume = 1'))
})

// ------------------------------------------------------------ browser routing

// Installs the fake browser audio stack with no native plugin present and
// restores every global afterwards, so each test starts from a clean slate.
async function withWebAudio(outputs, fn) {
  delete globalThis.Capacitor
  const fake = installFakeWebAudio(outputs)
  try {
    return await fn(fake)
  } finally {
    fake.restore()
  }
}

test('browser routing switches the remote-audio sink through setSinkId', async () => {
  await withWebAudio([
    { kind: 'audiooutput', deviceId: 'spk-1', label: 'Speaker' },
    { kind: 'audiooutput', deviceId: 'ear-1', label: 'Earpiece' },
    { kind: 'audioinput', deviceId: 'mic-1', label: 'Microphone' },
  ], async (fake) => {
    assert.equal(isNativeCallAudioRouteAvailable(), false)
    assert.equal(isWebCallAudioRouteAvailable(), true)
    assert.equal(isCallAudioRouteAvailable(), true)

    const loud = await applyCallAudioRoute({ enabled: true })
    assert.equal(loud.mode, 'web')
    assert.equal(loud.matched, true)
    assert.equal(loud.active, true)
    assert.equal(loud.label, 'Loudspeaker')

    const ear = await applyCallAudioRoute({ enabled: false })
    assert.equal(ear.active, false)
    assert.equal(ear.label, 'Earpiece')

    assert.deepEqual(fake.sinks, ['spk-1', 'ear-1'])
  })
})

test('browser routing reports "System default" when no output device matches', async () => {
  await withWebAudio([{ kind: 'audiooutput', deviceId: 'default', label: 'Default' }], async (fake) => {
    const result = await applyCallAudioRoute({ enabled: true })
    assert.equal(result.mode, 'web')
    assert.equal(result.matched, false)
    assert.equal(result.active, false)
    assert.equal(result.label, 'System default')
    // The system default sink is still selected explicitly.
    assert.deepEqual(fake.sinks, [''])
  })
})

test('the sink resolver only ever considers audio output devices', async () => {
  await withWebAudio([
    { kind: 'audioinput', deviceId: 'mic-1', label: 'Speaker Microphone' },
    { kind: 'audiooutput', deviceId: 'spk-2', label: 'Speaker' },
  ], async () => {
    const sink = await resolveCallAudioSink(true)
    assert.equal(sink.matched, true)
    assert.equal(sink.sinkId, 'spk-2')
  })
})

test('resetting the web route returns the sink to the system default', async () => {
  await withWebAudio([{ kind: 'audiooutput', deviceId: 'spk-1', label: 'Speaker' }], async (fake) => {
    await applyCallAudioRoute({ enabled: true })
    await resetCallAudioRoute()
    assert.equal(fake.sinks.at(-1), '')
  })
})

test('describeCallAudioRoute names the routing mode and route', async () => {
  // Unsupported in the bare runner: no Capacitor plugin and no HTMLMediaElement.
  assert.deepEqual(describeCallAudioRoute(false), {
    mode: 'unsupported', active: false, matched: false, label: 'System default',
  })

  await withWebAudio([{ kind: 'audiooutput', deviceId: 'spk-1', label: 'Speaker' }], () => {
    const described = describeCallAudioRoute(true)
    assert.equal(described.mode, 'web')
    assert.equal(described.active, true)
    assert.equal(described.label, 'Loudspeaker')
  })
})

test('the unified route helper dispatches native and web without a device gap', () => {
  const source = sourceOf('../src/lib/callAudioRoute.js')
  // Availability is the union of the two mechanisms.
  assert.ok(source.includes('isNativeCallAudioRouteAvailable() || isWebCallAudioRouteAvailable()'))
  // One apply path drives the plugin on native and setSinkId on the web.
  assert.ok(source.includes('if (isNativeCallAudioRouteAvailable())'))
  assert.ok(source.includes('await setCallSpeakerphone(next, active)'))
  assert.ok(source.includes('await element.setSinkId(sink.sinkId)'))
  assert.ok(source.includes("'System default'"))
})

test('the call context routes through the unified helper and stores the active output', () => {
  const context = sourceOf('../src/lib/CallContext.jsx')
  assert.ok(context.includes('applyCallAudioRoute({ enabled: next, audioElement, active })'))
  assert.ok(context.includes('describeCallAudioRoute(speakerphone)'))
  assert.ok(context.includes('patchCall({ speakerphone, audioOutput: output })'))
  // No native-only call survives in the provider, so the web build is not short-circuited.
  assert.ok(!context.includes('setCallSpeakerphone'))
})
