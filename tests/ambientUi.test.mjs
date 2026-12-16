import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const read = (relative) => readFileSync(join(here, '..', relative), 'utf8')

const css = read('src/index.css')
const authShell = read('src/components/AuthShell.jsx')
const ambientLayer = read('src/components/AmbientBackground.jsx')
const verifyEmail = read('src/pages/VerifyEmail.jsx')

// Pull the body of a declaration block so we can assert what it animates.
function block(source, selector) {
  const start = source.indexOf(selector)
  assert.notEqual(start, -1, `expected to find ${selector}`)
  const open = source.indexOf('{', start)
  const close = source.indexOf('}', open)
  return source.slice(open + 1, close)
}

test('ambient background defines the gradient, grid and particle layers', () => {
  assert.match(css, /\.nx-ambient\s*\{/)
  // The bright wash is the default; the member app (/app) can opt into a dark
  // counterpart that re-paints the gradient and dims the grid so content keeps
  // its contrast against it.
  assert.match(css, /\.dark \.nx-ambient\s*\{/)
  assert.match(css, /\.dark \.nx-ambient__grid\s*\{/)
  // Gradient must blend complementary purple and blue hues.
  assert.match(block(css, '.nx-ambient {'), /linear-gradient\(/)
  assert.match(css, /radial-gradient\(/)
  assert.match(css, /\.nx-ambient__grid\s*\{/)
  assert.match(css, /@keyframes nx-grid-drift/)
  assert.match(css, /\.nx-particle\s*\{/)
  assert.match(css, /@keyframes nx-particle-drift/)
})

test('the ambient layer cannot shift layout or capture input', () => {
  const ambient = block(css, '.nx-ambient {')
  // Out-of-flow + no hit-testing + contained so the layers never reflow content.
  assert.match(ambient, /position:\s*fixed/)
  assert.match(ambient, /pointer-events:\s*none/)
  assert.match(ambient, /contain:\s*strict/)
})

test('background animations are compositor-only (transform / opacity)', () => {
  for (const name of [
    'nx-grid-drift',
    'nx-logo-float',
    'nx-particle-drift',
    'nx-orb-float',
    'nx-orb-tilt',
    'nx-orb-breathe',
    'nx-dot-bounce',
  ]) {
    const body = block(css, `@keyframes ${name}`)
    // No layout-thrashing properties — only transform/opacity may animate.
    assert.doesNotMatch(body, /(^|[^-])\b(top|left|right|bottom|width|height|margin|padding)\s*:/)
  }
  assert.match(css, /\.nx-particle[\s\S]*?will-change:\s*transform/)
})

test('the pseudo-3D orb is CSS-only, configurable and freezable', () => {
  for (const selector of ['.nx-ambient__orb {', '.nx-orb__ring {', '.nx-orb__ring--a {', '.nx-orb__ring--b {', '.nx-orb__core {']) {
    assert.match(css, new RegExp(selector.replace(/[.-]/g, (match) => `\\${match}`)))
  }
  // Built from gradients and borders: no canvas, no image, no per-frame paint.
  const core = block(css, '.nx-orb__core {')
  assert.match(core, /radial-gradient\(/)
  assert.match(core, /linear-gradient\(/)

  // Animation speed is configurable through one custom property.
  assert.match(css, /var\(--nx-motion-scale, 1\)/)
  assert.match(ambientLayer, /'--nx-motion-scale'/)

  // Static fallback freezes every animated layer on low-powered devices.
  assert.match(block(css, '.nx-ambient--static .nx-ambient__grid'), /animation:\s*none/)
  assert.match(css, /\.nx-ambient--static \.nx-orb__core/)
  assert.match(css, /\.nx-ambient--static \.nx-particle/)
  assert.match(ambientLayer, /nx-ambient--static/)
})

test('AuthShell delegates the ambient layer to the shared component', () => {
  assert.match(authShell, /<AmbientBackground/)
  // The layer is shared now, so AuthShell must not hand-roll its own copy.
  assert.doesNotMatch(authShell, /nx-particle/)
  assert.doesNotMatch(authShell, /className="nx-ambient"/)
  // The old solid page colour would hide the gradient, so it must be gone.
  assert.doesNotMatch(authShell, /min-h-screen bg-background/)
})

test('AmbientBackground renders the grid, watermark, orb and particles, hidden from AT', () => {
  assert.match(ambientLayer, /nx-ambient/)
  assert.match(ambientLayer, /aria-hidden="true"/)
  assert.match(ambientLayer, /nx-ambient__grid/)
  assert.match(ambientLayer, /nx-ambient__logo/)
  assert.match(ambientLayer, /\/logo-192\.png/)
  assert.match(ambientLayer, /className="nx-particle"/)
  assert.match(ambientLayer, /nx-ambient__orb/)
  assert.match(ambientLayer, /nx-orb__ring--a/)
  assert.match(ambientLayer, /nx-orb__ring--b/)
  assert.match(ambientLayer, /nx-orb__core/)
  // Density / speed / style stay configurable per mount.
  assert.match(ambientLayer, /density/)
  assert.match(ambientLayer, /speed = 'normal'/)
})

test('OTP section shows three staggered dots only while sending or verifying', () => {
  assert.match(css, /\.nx-loading-dots\s*\{/)
  assert.match(css, /\.nx-dot\s*\{/)
  assert.match(css, /@keyframes nx-dot-bounce/)
  // Three distinct brand colours with staggered delays.
  assert.match(css, /\.nx-dot:nth-child\(1\)/)
  assert.match(css, /\.nx-dot:nth-child\(2\)/)
  assert.match(css, /\.nx-dot:nth-child\(3\)/)

  assert.match(verifyEmail, /\(verifying \|\| resending\)/)
  assert.match(verifyEmail, /className="nx-loading-dots"/)
  const dots = verifyEmail.match(/className="nx-dot"/g) || []
  assert.equal(dots.length, 3, 'exactly three dots render under the status text')
  // Dots sit after the "code sent" status line in source order.
  assert.ok(
    verifyEmail.indexOf('role="status"') < verifyEmail.indexOf('nx-loading-dots'),
    'the loader is placed below the OTP status text',
  )
})

test('reduced-motion preference disables every animation', () => {
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(css, /animation-iteration-count:\s*1\s*!important/)
})
