// Decides how much ambient decoration a device should receive.
//
// The ambient layer is cheap (compositor-only transforms) but on genuinely
// low-powered hardware — or when the user has asked for reduced motion, or is
// on a metered/save-data connection — we fall back to a static, sparser scene.
// Every input is optional, so the helper never throws on an unknown device and
// is trivial to unit test.
//
// The returned `density` is a key of PARTICLE_PRESETS in ./particleField.js, so
// the two modules never disagree about how many particles a preset means.

export const AMBIENT_SPEED = {
  slow: 1.6,
  normal: 1,
  fast: 0.6,
}

// Below these cores/memory values the device is treated as constrained.
const FLOOR_CORES = 4
const FLOOR_MEMORY = 4
// Assumed when the browser exposes no capability signal at all.
const ASSUMED_CORES = 8
const ASSUMED_MEMORY = 8

export function resolveAmbientQuality({
  reducedMotion = false,
  saveData = false,
  hardwareConcurrency,
  deviceMemory,
} = {}) {
  const cores = Number.isFinite(hardwareConcurrency) ? hardwareConcurrency : ASSUMED_CORES
  const memory = Number.isFinite(deviceMemory) ? deviceMemory : ASSUMED_MEMORY
  const constrained = reducedMotion || saveData || cores <= FLOOR_CORES || memory <= FLOOR_MEMORY

  return {
    // A reduced-motion request or a metered connection stops the motion
    // entirely; merely low-end hardware keeps a gentle animation.
    animated: !reducedMotion && !saveData,
    constrained,
    density: constrained ? 'sparse' : 'default',
    showOrb: !constrained,
  }
}
