import Header from './Header'
import AuthBottomNav from './AuthBottomNav'
import AmbientBackground from './AmbientBackground'

export default function AuthShell({ children, title, subtitle, compact = false }) {
  return (
    // `min-h-dvh` (not `100vh`) so the page tracks the dynamic Android viewport
    // as the URL/gesture bars settle; the bottom padding clears the fixed auth
    // navigation *plus* the device gesture-bar inset.
    <div className="relative min-h-dvh text-foreground pb-[calc(6rem_+_var(--safe-area-bottom,0px))] md:pb-0">
      {/* Shared, out-of-flow, aria-hidden and pointer-events:none ambient layer
          so it never affects layout, focus order or the accessibility tree. */}
      <AmbientBackground seed={31} />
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
