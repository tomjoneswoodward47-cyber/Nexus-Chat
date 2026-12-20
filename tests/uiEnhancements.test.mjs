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

  // The registry also covers the app chrome (sign-out, menu, refresh, ...).
  assert.ok(declared.size >= 20, `expected a full registry, found ${declared.size} names`)

  const names = [...nav.matchAll(/icon: '([^']+)'/g)].map((match) => match[1])
  assert.equal(names.length, 10, 'all ten admin sections declare an icon')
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

  // Shared chrome: the admin panel's account control is the shared icon button.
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

// ---- Design-token compliance (backgrounds, contrast, effects) -------------

// Relative luminance of the two alpha-free colour notations the token sheet
// uses: `#rrggbb` (the font colours) and the `H S% L%` triple that Tailwind
// wraps in `hsl(var(--token))`.
function hslToRgb(hue, saturation, lightness) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const sector = (((hue % 360) + 360) % 360) / 60
  const second = chroma * (1 - Math.abs((sector % 2) - 1))
  const [r, g, b] = sector < 1 ? [chroma, second, 0]
    : sector < 2 ? [second, chroma, 0]
      : sector < 3 ? [0, chroma, second]
        : sector < 4 ? [0, second, chroma]
          : sector < 5 ? [second, 0, chroma]
            : [chroma, 0, second]
  const match = lightness - chroma / 2
  return [r, g, b].map((value) => Math.round((value + match) * 255))
}

function toRgb(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) {
    const n = Number.parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const triple = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/.exec(value)
  assert.ok(triple, `unrecognised token value: ${value}`)
  return hslToRgb(Number(triple[1]), Number(triple[2]) / 100, Number(triple[3]) / 100)
}

function luminance([r, g, b]) {
  const channel = (value) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((left, right) => right - left)
  return (hi + 0.05) / (lo + 0.05)
}

// Pull the body of a declaration block, tolerating nested braces, so the
// light (`:root`) and dark (`.dark`) token sheets can be asserted separately.
function cssBlock(css, selector) {
  const start = css.indexOf(selector)
  assert.notEqual(start, -1, `expected to find ${selector} in index.css`)
  const open = css.indexOf('{', start)
  let depth = 0
  let end = -1
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1
    else if (css[index] === '}') {
      depth -= 1
      if (depth === 0) {
        end = index
        break
      }
    }
  }
  assert.notEqual(end, -1, `unbalanced declaration block for ${selector}`)
  return css.slice(open + 1, end)
}

// The design system ships a bright default (`:root`) and an opt-in dark
// counterpart (`.dark`) that only the member app (/app) applies to <html>.
function themeBlocks() {
  const css = read('src/index.css')
  const light = cssBlock(css, ':root {')
  const dark = cssBlock(css, '.dark {')
  return { light, dark, css }
}

function token(block, name) {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(block)
  assert.ok(match, `--${name} is not declared`)
  return match[1].trim()
}

test('brand text clears the WCAG AA contrast floor on the bright surfaces', () => {
  const { light } = themeBlocks()

  for (const surface of ['background', 'card']) {
    const background = toRgb(token(light, surface))
    for (const name of ['primary-text', 'destructive-text', 'font-color-muted']) {
      const ratio = contrastRatio(toRgb(token(light, name)), background)
      assert.ok(
        ratio >= 4.5,
        `--${name} is ${ratio.toFixed(2)}:1 on --${surface}, below the 4.5:1 AA floor`,
      )
    }
  }

  // The complaint that started this: these were 2.0:1 and 1.8:1 when the
  // *surface* colour was reused as text. The readable text tokens must stay
  // distinct from the brand surface colours.
  assert.notEqual(token(light, 'primary-text'), token(light, 'primary'))
  assert.notEqual(token(light, 'destructive-text'), token(light, 'destructive'))
})

test('every per-block card tint keeps its card text above the AA floor', () => {
  const { light } = themeBlocks()
  const texts = [
    ['foreground', toRgb(token(light, 'foreground'))],
    ['muted-foreground', toRgb(token(light, 'muted-foreground'))],
  ]
  // The card tints cycle across every `--tint-*` surface, so each one has to
  // carry both the body and the muted text at WCAG AA whatever colour a card
  // happens to land on.
  for (const tint of ['orange', 'yellow', 'red', 'blue', 'green', 'violet', 'purple']) {
    const surface = toRgb(token(light, `tint-${tint}`))
    for (const [label, text] of texts) {
      const ratio = contrastRatio(text, surface)
      assert.ok(
        ratio >= 4.5,
        `--tint-${tint} is ${ratio.toFixed(2)}:1 against --${label}, below the 4.5:1 AA floor`,
      )
    }
  }
})

test('the dark sheet keeps body, muted and brand text above the AA floor', () => {
  const { dark } = themeBlocks()

  for (const surface of ['background', 'card']) {
    const background = toRgb(token(dark, surface))
    for (const name of ['foreground', 'muted-foreground', 'font-color-muted', 'primary-text', 'destructive-text']) {
      const ratio = contrastRatio(toRgb(token(dark, name)), background)
      assert.ok(
        ratio >= 4.5,
        `--${name} is ${ratio.toFixed(2)}:1 on --${surface} in dark mode, below the 4.5:1 AA floor`,
      )
    }
  }

  // Brand foregrounds that sit on the saturated surfaces as white text.
  for (const surface of ['primary', 'accent', 'destructive']) {
    const ratio = contrastRatio(toRgb(token(dark, `${surface}-foreground`)), toRgb(token(dark, surface)))
    assert.ok(
      ratio >= 4.5,
      `--${surface}-foreground is ${ratio.toFixed(2)}:1 on --${surface} in dark mode, below the 4.5:1 AA floor`,
    )
  }
})

test('every dark card tint keeps its card text above the AA floor', () => {
  const { dark } = themeBlocks()
  const texts = [
    ['foreground', toRgb(token(dark, 'foreground'))],
    ['muted-foreground', toRgb(token(dark, 'muted-foreground'))],
  ]
  // The same seven-tint cycle drives the dark card surfaces, so each one must
  // still carry both text tokens at WCAG AA after the theme flips.
  for (const tint of ['orange', 'yellow', 'red', 'blue', 'green', 'violet', 'purple']) {
    const surface = toRgb(token(dark, `tint-${tint}`))
    for (const [label, text] of texts) {
      const ratio = contrastRatio(text, surface)
      assert.ok(
        ratio >= 4.5,
        `dark --tint-${tint} is ${ratio.toFixed(2)}:1 against --${label}, below the 4.5:1 AA floor`,
      )
    }
  }
})

test('dark mode is opt-in and scoped to the member app shell', () => {
  const css = read('src/index.css')
  // The token sheet declares a dark counterpart with its own colour scheme...
  assert.match(css, /\.dark\s*\{/, 'the dark token sheet is missing')
  assert.match(css, /color-scheme:\s*dark/)

  // ...but <html> only carries the class while the /app shell is mounted, so
  // the admin workspace, auth screens and public pages stay bright.
  const chatLayout = read('src/layouts/ChatLayout.jsx')
  assert.match(chatLayout, /classList\.toggle\('dark'/, 'the /app shell must scope the dark class')
  assert.match(chatLayout, /showThemeToggle/, 'the /app header must render the toggle')
  assert.doesNotMatch(read('src/layouts/AdminLayout.jsx'), /toggleTheme|\.dark\b/, 'the admin shell stays light')

  // The toggle lives in the shared Header and flips the stored preference.
  const header = read('src/components/Header.jsx')
  assert.match(header, /useTheme/)
  assert.match(header, /toggleTheme/)
  assert.match(header, /theme-light/)
  assert.match(header, /theme-dark/)
  assert.match(header, /aria-pressed/)

  // Tailwind must generate the class-driven dark variant.
  assert.match(read('tailwind.config.js'), /darkMode:\s*\[\s*'class'\s*\]/, 'dark mode must be class-driven')

  // The old hook stays gone; the provider modules own the state instead.
  assert.ok(!fs.existsSync(path.join(root, 'src/hooks/useTheme.js')), 'the removed hook must not return')
  assert.ok(fs.existsSync(path.join(root, 'src/lib/themeContextState.jsx')), 'the theme state module is missing')
  assert.ok(fs.existsSync(path.join(root, 'src/lib/ThemeContext.jsx')), 'the theme provider is missing')
})

test('the theme preference persists across reloads and tabs without a flash', () => {
  const state = read('src/lib/themeContextState.jsx')
  assert.match(state, /nexus-theme/, 'the storage key must be stable')
  assert.match(state, /localStorage/)

  const provider = read('src/lib/ThemeContext.jsx')
  assert.match(provider, /writeStoredTheme/, 'a change must be persisted')
  assert.match(provider, /addEventListener\('storage'/, 'the preference must sync across tabs')

  // Reload in dark mode must not flash light: the class is applied by an inline
  // bootstrap before React mounts.
  const html = read('index.html')
  assert.match(html, /localStorage\.getItem\('nexus-theme'\)/)
  assert.match(html, /classList\.add\('dark'\)/)
  assert.match(html, /colorScheme = 'dark'/)
})

test('brand text keeps its own token while surfaces keep the brand colour', () => {
  const config = read('tailwind.config.js')
  const textColor = config.slice(config.indexOf('textColor: {'), config.indexOf('plugins:'))
  // Only DEFAULT is remapped, so the foreground pair and every opacity
  // modifier survive and `.bg-primary` still paints the brand surface.
  assert.match(textColor, /primary: \{ DEFAULT: 'hsl\(var\(--primary-text\)\)' \}/)
  assert.match(textColor, /destructive: \{ DEFAULT: 'hsl\(var\(--destructive-text\)\)' \}/)
  assert.match(config, /primary: \{\s*DEFAULT: "hsl\(var\(--primary\)\)"/)
  assert.match(config, /destructive: \{[\s\S]{0,120}DEFAULT: "hsl\(var\(--destructive\)\)"/)
})

test('every interactive control exposes a visible focus indicator', () => {
  const { css } = themeBlocks()
  // Scoped with `:where()` and declared in the base layer so a component's own
  // `focus-visible:*` utilities still win.
  assert.ok(css.includes(':where(a, button, summary, [role="button"]):focus-visible'), 'the global focus indicator is missing')
  assert.match(css, /:where\(a, button, summary, \[role="button"\]\):focus-visible \{\s*outline: 2px solid hsl\(var\(--ring\)\);/)
})

test('the glass and panel surfaces paint with semantic tokens, not fixed greys', () => {
  // A fixed grey cannot follow the theme: the notification stack used to stay
  // near-black on the light theme, and the admin panels shipped their own
  // `bg-white dark:bg-slate-900` palette instead of `--card`.
  const surfaces = [
    'src/components/chat/NotificationStack.jsx',
    'src/components/AdminMaintenancePanel.jsx',
    'src/components/AdminDeployPanel.jsx',
    'src/components/chat/settings/AppearanceSettings.jsx',
    'src/components/NexusNumberInput.jsx',
  ]
  for (const file of surfaces) {
    assert.doesNotMatch(read(file), /\b(bg|text|border|ring)-(slate|gray|grey|zinc|neutral|stone)-\d{2,3}\b/, `${file} still hardcodes a grey`)
  }

  // These three must be entirely token-based. (The wallpaper grid keeps its
  // black scrim and white caption, which is an image overlay rather than a
  // themed surface, so it only has to clear the grey check above.)
  for (const file of surfaces.slice(0, 3).concat(surfaces[4])) {
    assert.doesNotMatch(read(file), /\b(bg|text|border)-(white|black)\b/, `${file} still hardcodes a fixed surface`)
  }

  // The toast keeps its frosted-glass treatment, now driven by the popover pair.
  const stack = read('src/components/chat/NotificationStack.jsx')
  assert.match(stack, /bg-popover\/95/)
  assert.match(stack, /border-border/)
  assert.match(stack, /text-popover-foreground/)
  assert.match(stack, /backdrop-blur-xl/)
})

