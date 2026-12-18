import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifestPath = path.join(root, 'public', 'ringtones', 'manifest.json')
if (!fs.existsSync(manifestPath)) throw new Error('Ringtone manifest is missing.')
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
if (!Array.isArray(manifest) || manifest.length === 0) throw new Error('Ringtone manifest is empty.')

const seen = new Map()
for (const preset of manifest) {
  if (preset.id === 'system_default') continue
  const filePath = path.join(root, 'public', 'ringtones', `${preset.id}.wav`)
  if (!fs.existsSync(filePath)) throw new Error(`Missing ringtone asset: ${preset.id}`)
  const bytes = fs.readFileSync(filePath)
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== preset.sha256) throw new Error(`Checksum mismatch: ${preset.id}`)
  if (seen.has(sha256)) throw new Error(`Duplicate ringtone asset: ${preset.id} and ${seen.get(sha256)}`)
  seen.set(sha256, preset.id)
}
console.log(`[ringtones] ${seen.size} distinct preset assets verified.`)
