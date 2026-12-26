export const WALLPAPERS = [
  {
    id: 'default',
    name: 'Default',
    url: null,
    preview: 'linear-gradient(135deg, #f3f4f6 0%, #e5e7eb 100%)',
    license: 'Built-in',
  },
  {
    id: 'dots',
    name: 'Soft Dots',
    url: '/wallpapers/pattern-dots.svg',
    preview: '/wallpapers/pattern-dots.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'waves',
    name: 'Ocean Waves',
    url: '/wallpapers/pattern-waves.svg',
    preview: '/wallpapers/pattern-waves.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'geometric',
    name: 'Geometric',
    url: '/wallpapers/pattern-geometric.svg',
    preview: '/wallpapers/pattern-geometric.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'nature',
    name: 'Nature Sky',
    url: '/wallpapers/pattern-nature.svg',
    preview: '/wallpapers/pattern-nature.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'abstract',
    name: 'Abstract',
    url: '/wallpapers/pattern-abstract.svg',
    preview: '/wallpapers/pattern-abstract.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'emerald',
    name: 'Emerald',
    url: '/wallpapers/pattern-emerald.svg',
    preview: '/wallpapers/pattern-emerald.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'sunset',
    name: 'Sunset',
    url: '/wallpapers/pattern-sunset.svg',
    preview: '/wallpapers/pattern-sunset.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'midnight',
    name: 'Midnight',
    url: '/wallpapers/pattern-midnight.svg',
    preview: '/wallpapers/pattern-midnight.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'grid',
    name: 'Blueprint',
    url: '/wallpapers/pattern-grid.svg',
    preview: '/wallpapers/pattern-grid.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'bubbles',
    name: 'Bubbles',
    url: '/wallpapers/pattern-bubbles.svg',
    preview: '/wallpapers/pattern-bubbles.svg',
    license: 'CC0 — Nexus Chat',
  },
  {
    id: 'confetti',
    name: 'Confetti',
    url: '/wallpapers/pattern-confetti.svg',
    preview: '/wallpapers/pattern-confetti.svg',
    license: 'CC0 — Nexus Chat',
  },
]

export function getWallpaperById(id) {
  return WALLPAPERS.find(w => w.id === id) || WALLPAPERS[0]
}
