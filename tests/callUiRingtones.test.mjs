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

test('ringtone catalog maps every preset to its own mp3/wav placeholder path', () => {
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
  // Dedicated per-preset path resolution for both formats, plus the default file.
  assert.match(catalog, /RINGTONE_DIRECTORY = '\/ringtones'/)
  assert.match(catalog, /RINGTONE_EXTENSIONS = \['mp3', 'wav'\]/)
  assert.match(catalog, /DEFAULT_RINGTONE_BASENAME = 'default'/)
  assert.match(catalog, /status: 'placeholder'/)
  assert.match(catalog, /vibratePattern/)
})

test('ringtone player resolves dropped-in files, loops, and stops the alert idempotently', () => {
  const player = read('../src/lib/ringtonePlayer.js')
  assert.match(player, /player\.loop = loop/)
  assert.match(player, /resolveRingtonePath\(DEFAULT_RINGTONE_PATHS\)/)
  assert.match(player, /function stopAlert\(callId\)/)
  assert.match(player, /activeCallId !== callId/)
  // No synthesized substitute: a missing file fails silently, never oscillates.
  assert.doesNotMatch(player, /createOscillator/)
})

test('incoming ringer never plays a beep fallback and native players resolve mp3/wav/default', () => {
  const tones = read('../src/lib/callTones.js')
  assert.doesNotMatch(tones, /startPattern\('ringer'\)/)

  const android = read('../android/app/src/main/java/com/nexus/chat/app/IncomingCallService.java')
  assert.match(android, /String\[\] extensions = \{ "\.mp3", "\.wav" \}/)
  assert.match(android, /startRingerFromFile\("default"\)/)
  assert.match(android, /setLooping\(true\)/)
  assert.match(android, /stopRingerAndVibration/)

  const ios = read('../ios/App/App/NexusPushPlugin.swift')
  assert.match(ios, /for fileExtension in \["mp3", "wav"\]/)
  assert.match(ios, /ringtoneURL\(for: "default"\)/)
  assert.match(ios, /numberOfLoops = -1/)
})

test('settings shows a missing-file badge instead of substituting a tone', () => {
  const settings = read('../src/components/chat/settings/NotificationsSettings.jsx')
  assert.match(settings, /Audio file not uploaded yet/)
  assert.match(settings, /resetRingtoneAvailability/)
})
