import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AMBIENT_SPEED, resolveAmbientQuality } from '../src/lib/ambientQuality.js'
import { PARTICLE_PRESETS, buildParticleField } from '../src/lib/particleField.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8')

// ---- Icon registry (requirement 1) ----------------------------------------

test('every admin section resolves to a glyph in the central icon registry', () => {
  const nav = read('src/components/admin/AdminNav.jsx')
  const registry = read('src/components/Icon.jsx')
  const body = registry.slice(registry.indexOf('export const ICONS'), registry.indexOf('export const ICON_SIZES'))
  const declared = new Set([...body.matchAll(/'?([a-z][a-z-]*)'?\s*:\s*[A-Za-z]/g)].map((match) => match[1]))

  // The registry also covers the app chrome (theme, sign-out, menu, ...).
  assert.ok(declared.size >= 20, `expected a full registry, found ${declared.size} names`)

  const names = [...nav.matchAll(/icon: '([^']+)'/g)].map((match) => match[1])
  assert.equal(names.length, 9, 'all nine admin sections declare an icon')
  for (const name of names) {
    assert.ok(declared.has(name), `the registry has no glyph for "${name}"`)
  }
})

test('the registry centralises sizing, colour and accessible naming', () => {
  const registry = read('src/components/Icon.jsx')
  const sizes = registry.slice(registry.indexOf('export const ICON_SIZES'))
  for (const key of ['xs', 'sm', 'md', 'lg', 'xl']) {
    assert.match(sizes, new RegExp(`\\b${key}:\\s*'h-`), `ICON_SIZES is missing ${key}`)
  }
  // An unknown size degrades to the default instead of rendering unstyled.
  assert.match(registry, /ICON_SIZES\[size\] \|\| ICON_SIZES\.md/)
  // An unknown name renders nothing rather than crashing the screen.
  assert.match(registry, /if \(!Glyph\) return null/)
  // Titled icons are labelled; the rest are decorative and hidden from AT.
  assert.match(registry, /role: 'img', 'aria-label': title/)
  assert.match(registry, /'aria-hidden': 'true'/)
  // Colour comes from the inherited semantic token, so light/dark both work.
  assert.doesNotMatch(registry, /className=\{`[^`]*text-(slate|gray|zinc|white|black)/)
})

// ---- Reusable widgets (requirement 2) -------------------------------------

test('the shared widgets stay labelled, touch-sized and overflow-safe', () => {
  const widgets = read('src/components/ui/Widgets.jsx')
  assert.match(widgets, /export function IconButton/)
  assert.match(widgets, /export function SegmentedControl/)

  // Icon-only controls always carry an accessible name and a tooltip.
  assert.match(widgets, /aria-label=\{label\}/)
  assert.match(widgets, /title=\{label\}/)
  // Smallest target is 32px and the large variant reaches the 44px guideline.
  assert.match(widgets, /min-h-\[32px\]/)
  assert.match(widgets, /min-h-\[44px\]/)

  // The segmented control is a labelled toggle group, not an unlabelled div.
  assert.match(widgets, /role="group"/)
  assert.match(widgets, /aria-pressed=\{active\}/)
  // Options wrap instead of overflowing a narrow viewport.
  assert.match(widgets, /flex-wrap/)
  // Both widgets resolve glyphs through the shared registry.
  assert.match(widgets, /from '\.\.\/Icon'/)
})

// ---- Ambient fallback (requirement 4) -------------------------------------

test('ambient quality degrades to a static, sparser scene on weak devices', () => {
  const full = resolveAmbientQuality({ hardwareConcurrency: 8, deviceMemory: 8 })
  assert.deepEqual(full, { animated: true, constrained: false, density: 'default', showOrb: true })

  const reduced = resolveAmbientQuality({ reducedMotion: true, hardwareConcurrency: 8, deviceMemory: 8 })
  assert.equal(reduced.animated, false)
  assert.equal(reduced.density, 'sparse')
  assert.equal(reduced.showOrb, false)

  // A metered connection stops the motion entirely.
  assert.equal(resolveAmbientQuality({ saveData: true }).animated, false)

  for (const weak of [{ hardwareConcurrency: 2 }, { deviceMemory: 2 }, { hardwareConcurrency: 4, deviceMemory: 4 }]) {
    const quality = resolveAmbientQuality(weak)
    assert.equal(quality.constrained, true)
    assert.equal(quality.density, 'sparse')
    assert.equal(quality.showOrb, false)
    // Low-end hardware alone keeps a gentle animation — only an explicit
    // reduced-motion or save-data request freezes the scene.
    assert.equal(quality.animated, true)
  }

  // A device that reports nothing gets the full scene, not an accidental fallback.
  assert.deepEqual(resolveAmbientQuality(), full)
  // Every density the resolver can return is a real particle preset, and the
  // fallback really is sparser.
  assert.ok(PARTICLE_PRESETS[full.density] > 0)
  assert.ok(PARTICLE_PRESETS[reduced.density] < PARTICLE_PRESETS[full.density])
})

test('the speed presets only ever scale the animation duration', () => {
  assert.ok(AMBIENT_SPEED.slow > AMBIENT_SPEED.normal)
  assert.ok(AMBIENT_SPEED.normal > AMBIENT_SPEED.fast)
  assert.ok(Object.values(AMBIENT_SPEED).every((value) => value > 0))
})

test('the particle field is deterministic, bounded and preset-driven', () => {
  const first = buildParticleField({ seed: 42 })
  assert.deepEqual(buildParticleField({ seed: 42 }), first, 'the same seed must render the same field')
  assert.notDeepEqual(buildParticleField({ seed: 43 }), first)

  assert.equal(first.length, PARTICLE_PRESETS.default)
  assert.equal(buildParticleField({ density: 'sparse' }).length, PARTICLE_PRESETS.sparse)
  assert.equal(buildParticleField({ density: 'dense' }).length, PARTICLE_PRESETS.dense)
  // An unknown preset falls back to the default rather than an empty sky.
  assert.equal(buildParticleField({ density: 'nope' }).length, PARTICLE_PRESETS.default)

  for (const particle of first) {
    const left = Number.parseFloat(particle.left)
    const top = Number.parseFloat(particle.top)
    assert.ok(left >= 0 && left <= 100, `left ${particle.left} is off-canvas`)
    assert.ok(top >= 0 && top <= 100, `top ${particle.top} is off-canvas`)
    assert.ok(particle.size >= 4 && particle.size <= 9)
    assert.ok(particle.duration >= 16 && particle.duration <= 28)
    assert.ok(particle.delay >= 0 && particle.delay <= 6)
    assert.match(particle.color, /^#[0-9a-f]{6}$/i)
  }

  // A caller asking for an unbounded field is still capped.
  assert.ok(buildParticleField({ count: 9999 }).length <= 28)
  assert.equal(buildParticleField({ count: 0 }).length, 0)
})

// ---- Widget adoption (requirement 2) --------------------------------------

test('navigation and chrome draw glyphs from the registry instead of the icon packages', () => {
  const registryBody = read('src/components/Icon.jsx')
  const declared = new Set(
    [...registryBody.slice(registryBody.indexOf('export const ICONS'), registryBody.indexOf('export const ICON_SIZES'))
      .matchAll(/'?([a-z][a-z-]*)'?\s*:\s*[A-Za-z]/g)].map((match) => match[1]),
  )

  for (const rel of [
    'src/components/chat/AppBottomNav.jsx',
    'src/components/chat/AppTopNav.jsx',
    'src/components/chat/appBottomNavState.jsx',
    'src/components/DownloadBottomNav.jsx',
    'src/components/AuthBottomNav.jsx',
    'src/components/Header.jsx',
    'src/components/admin/AdminNav.jsx',
    'src/components/admin/AdminMobileNav.jsx',
  ]) {
    const source = read(rel)
    assert.doesNotMatch(source, /from '@heroicons\/react/, `${rel} must resolve icons through the registry`)
    assert.doesNotMatch(source, /from 'lucide-react'/, `${rel} must resolve icons through the registry`)
    // Every statically named glyph in the file must exist in the registry.
    for (const match of source.matchAll(/\b(?:icon|name)(?::|=")\s*'?([a-z][a-z-]*)'?/g)) {
      const candidate = match[1]
      // `icon:` object keys such as `icon: 'home'` and `name="sign-out"` only.
      if (!candidate || candidate === 'icon' || candidate === 'name') continue
      if (!/[a-z]/.test(candidate)) continue
      assert.ok(declared.has(candidate), `${rel} references an unknown glyph "${candidate}"`)
    }
  }
})

test('the widgets are adopted in both the member app and the admin panel', () => {
  // Member app: the feed timeframe filter is now the shared control, and the
  // "Active:" chip that names the window is preserved.
  const feeds = read('src/pages/FeedsPage.jsx')
  assert.match(feeds, /<SegmentedControl/)
  assert.match(feeds, /data-testid="active-timeframe"/)
  assert.doesNotMatch(feeds, /aria-label="Filter posts by timeframe"[\s\S]{0,200}<select/, 'the raw select is replaced')

  // Admin panel: the member directory gained the same control for role filtering.
  const manager = read('src/components/AdminMemberManager.jsx')
  assert.match(manager, /<SegmentedControl/)
  assert.match(manager, /label="Filter members by role"/)

  // Shared chrome: the header theme toggle is the shared icon button.
  assert.match(read('src/components/Header.jsx'), /<IconButton/)
  assert.match(read('src/layouts/AdminLayout.jsx'), /<IconButton/)
})

// ---- Admin mobile navigation (requirement 5) ------------------------------

test('the admin bottom navigation is mobile-only, labelled and touch-sized', () => {
  const nav = read('src/components/admin/AdminMobileNav.jsx')
  const layout = read('src/layouts/AdminLayout.jsx')

  // Below `lg` the sidebar is gone, so the tab bar is the only navigation.
  assert.match(nav, /lg:hidden/)
  assert.match(nav, /data-admin-bottom-nav/)
  assert.match(nav, /aria-label="Admin sections"/)
  // Active state is announced, not conveyed by colour alone.
  assert.ok(nav.includes("aria-current={active ? 'page' : undefined}"), 'the active tab must expose aria-current')
  // Clears the home indicator / gesture bar on every mobile OS.
  assert.ok(nav.includes('pb-[env(safe-area-inset-bottom)]'), 'the tab bar must respect the safe area')

  // Four primary sections plus a labelled overflow sheet for the other five.
  const primary = (nav.match(/PRIMARY_IDS = \[([^\]]+)\]/) || [])[1]
  assert.ok(primary, 'the primary tab set must be declared')
  const primaryIds = [...primary.matchAll(/'([^']+)'/g)].map((match) => match[1])
  assert.equal(primaryIds.length, 4)
  const sectionIds = [...read('src/components/admin/AdminNav.jsx').matchAll(/id: '([^']+)'/g)].map((match) => match[1])
  for (const id of primaryIds) {
    assert.ok(sectionIds.includes(id), `PRIMARY_IDS references an unknown section: ${id}`)
  }
  assert.match(nav, /ADMIN_NAV_ITEMS\.map/, 'the sheet must list every admin section')
  assert.ok(nav.includes('aria-expanded={moreOpen}'))
  assert.ok(nav.includes('aria-haspopup="dialog"'))
  assert.match(nav, /role="dialog"/)
  assert.match(nav, /aria-modal="true"/)
  // A modal sheet must be dismissable from the keyboard.
  assert.match(nav, /event\.key === 'Escape'/)
  // Comfortable targets: 60px sheet rows and a 12rem-wide icon pill.
  assert.match(nav, /min-h-\[60px\]/)

  // The layout mounts it once, reserves room for it and keeps no hamburger.
  assert.match(layout, /<AdminMobileNav \/>/)
  assert.ok(layout.includes('pb-[calc(env(safe-area-inset-bottom)+5.5rem)]'), 'main must clear the tab bar')
  assert.match(layout, /lg:pb-6/)
  assert.doesNotMatch(layout, /menuOpen/)
  assert.doesNotMatch(layout, /hamburger/i)
})
