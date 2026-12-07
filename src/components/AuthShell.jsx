import Header from './Header'
import AuthBottomNav from './AuthBottomNav'

// Decorative particles. Positions/sizes/timings are static — motion is driven
// purely by CSS transforms, so nothing runs on the JS main thread. Kept few and
// small to protect low-end devices, and colour-matched to the brand palette.
const PARTICLES = [
  { left: '7%', top: '16%', size: 8, color: '#22d3ee', duration: 19, delay: 0 },
  { left: '20%', top: '68%', size: 6, color: '#a855f7', duration: 23, delay: 2.4 },
  { left: '33%', top: '38%', size: 5, color: '#ec4899', duration: 17, delay: 4.1 },
  { left: '46%', top: '82%', size: 7, color: '#60a5fa', duration: 25, delay: 1.2 },
  { left: '58%', top: '22%', size: 5, color: '#a855f7', duration: 20, delay: 3.6 },
  { left: '69%', top: '58%', size: 8, color: '#22d3ee', duration: 22, delay: 0.8 },
  { left: '80%', top: '34%', size: 6, color: '#ec4899', duration: 18, delay: 5.2 },
  { left: '90%', top: '74%', size: 5, color: '#60a5fa', duration: 24, delay: 2 },
  { left: '14%', top: '92%', size: 6, color: '#22d3ee', duration: 21, delay: 3.1 },
  { left: '62%', top: '8%', size: 5, color: '#a855f7', duration: 19, delay: 4.7 },
  { left: '88%', top: '52%', size: 7, color: '#ec4899', duration: 26, delay: 1.6 },
]

export default function AuthShell({ children, title, subtitle, compact = false }) {
  return (
    <div className="relative min-h-screen text-foreground pb-24 md:pb-0">
      {/* Out-of-flow, aria-hidden and pointer-events:none so it never affects
          layout, focus order or the accessibility tree. */}
      <div className="nx-ambient" aria-hidden="true">
        <div className="nx-ambient__grid" />
        <img className="nx-ambient__logo" src="/logo-192.png" alt="" decoding="async" />
        <div className="nx-ambient__particles">
          {PARTICLES.map((particle, index) => (
            <span
              key={index}
              className="nx-particle"
              style={{
                left: particle.left,
                top: particle.top,
                width: particle.size,
                height: particle.size,
                background: particle.color,
                animationDuration: `${particle.duration}s`,
                animationDelay: `${particle.delay}s`,
              }}
            />
          ))}
        </div>
      </div>
      <Header />
      <main className={`mx-auto flex flex-col px-5 py-12 sm:px-8 sm:py-16 ${compact ? 'max-w-lg' : 'max-w-5xl'} chat-enter`}>
        {(title || subtitle) && (
          <div className="mb-6 max-w-2xl">
            {title && <h2 className="text-3xl font-semibold sm:text-4xl">{title}</h2>}
            {subtitle && <p className="mt-3 text-base leading-7 text-muted-foreground">{subtitle}</p>}
          </div>
        )}
        <div>
          {children}
        </div>
      </main>
      <AuthBottomNav />
    </div>
  )
}
