// The reusable ambient background: a gradient wash, a drifting grid, a floating
// brand watermark, a pseudo-3D orb and low-opacity particles.
//
// Every layer is out-of-flow (fixed), pointer-events:none and animates only
// `transform`/`opacity`, so the work stays on the compositor and the foreground
// keeps its contrast. Density, animation speed and visual style are all
// configurable, and the layer degrades to a static, sparser scene on
// low-powered devices or when the user prefers reduced motion
// (see src/lib/ambientQuality.js).

import { useMemo } from 'react'
import { buildParticleField } from '../lib/particleField'
import { AMBIENT_SPEED, resolveAmbientQuality } from '../lib/ambientQuality'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

// Reads the device's capability signals once. Every signal is optional: an
// older browser without `hardwareConcurrency`, `deviceMemory` or `connection`
// simply reports the capable default and gets the full scene.
function detectQuality() {
  if (typeof window === 'undefined') return resolveAmbientQuality({})
  const nav = window.navigator || {}
  return resolveAmbientQuality({
    reducedMotion: window.matchMedia?.(REDUCED_MOTION_QUERY)?.matches ?? false,
    saveData: Boolean(nav.connection?.saveData),
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
  })
}

export default function AmbientBackground({
  variant = 'aurora',
  density,
  speed = 'normal',
  animated,
  orb,
  seed = 1337,
  colors,
  className = '',
}) {
  const quality = useMemo(detectQuality, [])
  const resolvedDensity = density || quality.density
  const isAnimated = animated ?? quality.animated
  const showOrb = orb ?? quality.showOrb
  const motionScale = AMBIENT_SPEED[speed] ?? AMBIENT_SPEED.normal

  const particles = useMemo(
    () => buildParticleField({ density: resolvedDensity, seed, colors }),
    [resolvedDensity, seed, colors],
  )

  return (
    <div
      className={`nx-ambient ${isAnimated ? '' : 'nx-ambient--static'} ${className}`.trim()}
      data-ambient-variant={variant}
      aria-hidden="true"
      style={{ '--nx-motion-scale': isAnimated ? motionScale : 1 }}
    >
      <div className="nx-ambient__grid" />
      {showOrb && (
        <div className="nx-ambient__orb">
          <span className="nx-orb__ring nx-orb__ring--a" />
          <span className="nx-orb__ring nx-orb__ring--b" />
          <span className="nx-orb__core" />
        </div>
      )}
      <img className="nx-ambient__logo" src="/logo-192.png" alt="" decoding="async" />
      <div className="nx-ambient__particles">
        {particles.map((particle) => (
          <span
            key={particle.id}
            className="nx-particle"
            style={{
              left: particle.left,
              top: particle.top,
              width: particle.size,
              height: particle.size,
              background: particle.color,
              animationDuration: `${(particle.duration * motionScale).toFixed(1)}s`,
              animationDelay: `${particle.delay}s`,
            }}
          />
        ))}
      </div>
    </div>
  )
}
