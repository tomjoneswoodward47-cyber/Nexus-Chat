import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(root, relative))

// Decodes an image to straight (non-premultiplied) RGBA so we can reason about
// the alpha channel exactly as it was authored.
async function rgba(relative) {
  return sharp(read(relative)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
}

function summarize({ data, info }) {
  const { width, height, channels } = info
  let min = 255
  let max = 0
  let transparent = 0
  let opaque = 0
  let semi = 0
  let maxSpread = 0
  for (let i = 0; i < data.length; i += channels) {
    const a = data[i + 3]
    if (a < min) min = a
    if (a > max) max = a
    if (a === 0) transparent += 1
    else if (a === 255) opaque += 1
    else semi += 1
    if (a > 0) {
      const spread = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2])
      if (spread > maxSpread) maxSpread = spread
    }
  }
  const at = (x, y) => data[(y * width + x) * channels + 3]
  return { width, height, channels, min, max, transparent, opaque, semi, maxSpread, at }
}

// Web logos + emblem that must float on a transparent background.
const TRANSPARENT = [
  'public/logo.png',
  'public/logo-192.png',
  'public/logo-mark-128.png',
  'assets/brand/exports/web/nexus-chat-logo.png',
  'assets/brand/exports/icons/nexus-chat-mark-transparent-512.png',
]

// Icons the platform paints its own chrome behind, so they must stay opaque.
const OPAQUE = [
  'public/logo-maskable-512.png',
  'public/apple-touch-icon.png',
]

test('shipped web logos and emblem have a fully transparent background', async () => {
  for (const relative of TRANSPARENT) {
    const image = await rgba(relative)
    const stats = summarize(image)
    assert.equal(stats.min, 0, `${relative} keeps transparent pixels`)
    assert.equal(stats.max, 255, `${relative} keeps opaque artwork`)
    assert.ok(stats.transparent > 0, `${relative} has transparent pixels`)
    assert.ok(stats.semi > 0, `${relative} resolved a soft alpha edge instead of a hard cutout`)
    // A transparent margin at every corner proves no opaque background plate
    // was baked into the tile.
    const { width, height } = stats
    for (const [x, y] of [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]) {
      assert.equal(stats.at(x, y), 0, `${relative} corner (${x}, ${y}) is transparent`)
    }
  }
})

test('transparent regions reveal the surface behind the logo, never a background box', async () => {
  const backgrounds = {
    white: { r: 255, g: 255, b: 255 },
    black: { r: 0, g: 0, b: 0 },
    navy: { r: 15, g: 23, b: 42 },
  }
  for (const relative of TRANSPARENT) {
    const { data, info } = await rgba(relative)
    const { width, height, channels } = info
    for (const [name, bg] of Object.entries(backgrounds)) {
      // Flattening composites the logo onto a solid surface, exactly like a tab
      // or badge would. Anything left behind where the source is transparent is
      // a background artifact.
      const { data: flat, info: flatInfo } = await sharp(read(relative))
        .flatten({ background: bg })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      assert.equal(flatInfo.channels, channels, `${relative} over ${name} channel parity`)
      let mismatches = 0
      let firstAt = -1
      for (let i = 0; i < data.length; i += channels) {
        if (data[i + 3] !== 0) continue
        if (
          Math.abs(flat[i] - bg.r) > 1 ||
          Math.abs(flat[i + 1] - bg.g) > 1 ||
          Math.abs(flat[i + 2] - bg.b) > 1
        ) {
          mismatches += 1
          if (firstAt === -1) firstAt = i / channels
        }
      }
      assert.equal(
        mismatches,
        0,
        `${relative} over ${name} leaked ${mismatches} background pixels (first at index ${firstAt})`,
      )
    }
  }
})

test('transparent exports keep the original logo colours, not a flattened silhouette', async () => {
  // The emblem carries a saturated neon gradient; a de-fringe that over-corrects
  // would desaturate the artwork to grey or white. Assert strong colour remains.
  for (const relative of TRANSPARENT) {
    const stats = summarize(await rgba(relative))
    assert.ok(
      stats.maxSpread >= 40,
      `${relative} preserved saturated logo colour (max channel spread ${stats.maxSpread})`,
    )
  }
})

test('maskable PWA and iOS app icons keep an opaque background', async () => {
  for (const relative of OPAQUE) {
    const stats = summarize(await rgba(relative))
    assert.equal(stats.min, 255, `${relative} has no transparent pixels`)
    assert.equal(stats.max, 255, `${relative} is fully opaque`)
    assert.equal(stats.transparent, 0, `${relative} has no transparent pixels`)
  }
})

test('transparency ships in PNG (alpha), WebP and SVG, and emblem tiles stay square', async () => {
  const png = await sharp(read('assets/brand/exports/web/nexus-chat-logo.png')).metadata()
  assert.equal(png.format, 'png', 'web logo is PNG')
  assert.equal(png.hasAlpha, true, 'web logo PNG carries an alpha channel')

  const webp = await sharp(read('assets/brand/exports/web/nexus-chat-logo.webp')).metadata()
  assert.equal(webp.format, 'webp', 'web logo ships as WebP')
  assert.equal(webp.hasAlpha, true, 'web logo WebP carries an alpha channel')

  const svg = read('assets/brand/exports/web/nexus-chat-logo.svg').toString('utf8')
  assert.match(svg, /data:image\/png;base64,/, 'SVG wraps the transparent PNG artwork')

  for (const relative of [
    'public/logo-mark-128.png',
    'assets/brand/exports/icons/nexus-chat-mark-transparent-512.png',
  ]) {
    const info = await sharp(read(relative)).metadata()
    assert.equal(info.width, info.height, `${relative} keeps square emblem proportions`)
  }
})
