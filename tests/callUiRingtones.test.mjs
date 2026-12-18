import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('callee incoming ringing hides Loudspeaker until pickup', () => {
  const overlay = read('../src/components/chat/VoiceCallOverlay.jsx')
  assert.match(overlay, /canShowLoudspeaker/)
  assert.match(overlay, /call\.direction === 'outgoing' && call\.state === 'ringing'/)
  assert.match(overlay, /call\.state === 'connecting'/)
  assert.match(overlay, /call\.state === 'connected'/)
  assert.match(overlay, /speakerphoneSupported && canShowLoudspeaker/)
  assert.doesNotMatch(overlay, /toggle.*(loudspeaker|speaker|earpiece)|(loudspeaker|speaker|earpiece).*toggle/i)
})

test('ringtone catalog contains every requested preset and bundled assets', () => {
  const catalog = read('../src/lib/ringtones.manifest.ts')
  for (const name of [
    'electronic_dance', 'elegant', 'fixed_telephone', 'interstellar', 'kalimba',
    'ukulele', 'vigorous', 'praise', 'opening', 'beacon', 'by_the_seaside',
    'silk', 'harp', 'piano_riff',
    'iphone_opening', 'iphone_reflection', 'iphone_marquee', 'iphone_radar',
    'iphone_beacon', 'iphone_silk',
    'samsung_over_the_horizon', 'samsung_morning_flower',
    'samsung_horizon_bells', 'samsung_serenity',
    'redmi_mi_remix', 'redmi_mi_jazz', 'redmi_mi_electronic', 'redmi_dawn',
    'nokia_tune_classic', 'nokia_pulse', 'nokia_aria', 'nokia_horizon',
  ]) assert.match(catalog, new RegExp(`id: '${name}'`))
})

test('incoming caller ringer uses loopable audio and stops together with vibration', () => {
  const android = read('../android/app/src/main/java/com/nexus/chat/app/IncomingCallService.java')
  const tones = read('../src/lib/callTones.js')
  assert.match(android, /setLooping\(true\)/)
  assert.match(android, /stopRingerAndVibration/)
  assert.match(android, /VibrationEffect\.createWaveform/)
  assert.match(tones, /ringerAudio\.loop = true/)
  assert.doesNotMatch(tones, /startPattern\('ringer'\)/)
})
