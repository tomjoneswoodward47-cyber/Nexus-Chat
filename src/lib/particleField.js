// Decorative particle field.
//
// Positions, sizes, colours and timings are derived from a fixed seed so the
// layout is stable across renders (no layout shift) and the visual never
// "jumps" between page loads. Motion itself is driven purely by CSS transforms
// on the compositor — nothing here runs on the JS main thread after mount.
//
// Density is configurable so heavy fields can be dialled down on low-powered
// devices (see AmbientBackground.jsx).

export const PARTICLE_COLORS = ['#22d3ee', '#a855f7', '#ec4899', '#60a5fa']

export const PARTICLE_PRESETS = {
  sparse: 6,
  default: 11,
  dense: 18,
}

const MAX_PARTICLES = 28

// Small deterministic PRNG (mulberry32) — same seed always yields the same
// field, so nothing shifts between renders.
function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function resolveCount({ count, density }) {
  if (Number.isFinite(count)) return Math.max(0, Math.min(MAX_PARTICLES, Math.round(count)))
  return PARTICLE_PRESETS[density] ?? PARTICLE_PRESETS.default
}

export function buildParticleField({ density = 'default', count, seed = 1337, colors = PARTICLE_COLORS } = {}) {
  const total = resolveCount({ count, density })
  const rand = mulberry32(seed)
  const palette = colors.length ? colors : PARTICLE_COLORS
  const field = []
  for (let index = 0; index < total; index += 1) {
    field.push({
      id: index,
      left: `${Math.round(4 + rand() * 92)}%`,
      top: `${Math.round(4 + rand() * 90)}%`,
      size: 4 + Math.round(rand() * 5), // 4–9px
      color: palette[Math.floor(rand() * palette.length)],
      duration: 16 + Math.round(rand() * 12), // 16–28s
      delay: Number((rand() * 6).toFixed(1)), // 0–6s
    })
  }
  return field
}
