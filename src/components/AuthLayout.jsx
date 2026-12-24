export default function AuthLayout({ children }) {
  // `min-h-dvh` rather than `100vh` so the shell matches the dynamic Android
  // viewport instead of overshooting under the system bars.
  return <div className="min-h-dvh">{children}</div>
}
