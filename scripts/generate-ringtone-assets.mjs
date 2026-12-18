import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'public', 'ringtones')
fs.mkdirSync(out, { recursive: true })

const presets = [
  'electronic_dance', 'elegant', 'fixed_telephone', 'interstellar', 'kalimba',
  'ukulele', 'vigorous', 'praise', 'opening', 'beacon', 'by_the_seaside',
  'silk', 'harp', 'piano_riff', 'iphone_opening', 'iphone_reflection',
  'iphone_marquee', 'iphone_radar', 'iphone_beacon', 'iphone_silk',
  'samsung_over_the_horizon', 'samsung_morning_flower', 'samsung_horizon_bells',
  'samsung_serenity', 'redmi_mi_remix', 'redmi_mi_jazz', 'redmi_mi_electronic',
  'redmi_dawn', 'nokia_tune_classic', 'nokia_pulse', 'nokia_aria', 'nokia_horizon',
]

function mulberry32(seed) {
  let value = seed >>> 0
  return () => {
    value += 0x6D2B79F5
    let next = value
    next = Math.imul(next ^ (next >>> 15), next | 1)
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61)
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296
  }
}

function wavHeader({ sampleRate, sampleCount }) {
  const dataBytes = sampleCount * 2
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataBytes, 40)
  return header
}

const manifest = []
for (let index = 0; index < presets.length; index += 1) {
  const id = presets[index]
  const sampleRate = 16000
  const lengthSeconds = 8
  const sampleCount = sampleRate * lengthSeconds
  const random = mulberry32(1000 + index)
  const base = 180 * (1.08 ** (index % 11))
  const scale = [1, 1.25, 1.5, 1.875, 2]
  const samples = Buffer.alloc(sampleCount * 2)

  for (let i = 0; i < sampleCount; i += 1) {
    const time = i / sampleRate
    const step = Math.floor(time * (2 + (index % 3))) % scale.length
    const beat = (time * (2 + (index % 3))) % 1
    const frequency = base * scale[step]
    const tone = Math.sin(2 * Math.PI * frequency * time)
      + 0.55 * Math.sin(2 * Math.PI * frequency * 1.5 * time + index)
    const pluck = tone * Math.exp(-7 * beat) * 0.18
    const bass = Math.sin(2 * Math.PI * (base * 0.5) * time) * 0.09
    const noise = (random() * 2 - 1) * Math.exp(-32 * beat) * 0.018
    const shimmer = Math.sin(2 * Math.PI * frequency * 2.01 * time)
      * Math.exp(-12 * ((time * 4) % 1)) * 0.03
    const envelope = Math.min(1, time * 2, (lengthSeconds - time) * 2)
    const value = Math.max(-1, Math.min(1, (pluck + bass + noise + shimmer) * envelope * 0.7))
    samples.writeInt16LE(Math.round(value * 32767), i * 2)
  }

  const data = Buffer.concat([wavHeader({ sampleRate, sampleCount }), samples])
  fs.writeFileSync(path.join(out, `${id}.wav`), data)
  manifest.push({
    id,
    name: id.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()),
    asset: `/ringtones/${id}.wav`,
    sha256: crypto.createHash('sha256').update(data).digest('hex'),
    bytes: data.length,
  })
}

manifest.push({ id: 'system_default', name: 'Device Default', asset: '', sha256: '', bytes: 0 })
fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`Generated ${presets.length} distinct original ringtone tracks.`)
