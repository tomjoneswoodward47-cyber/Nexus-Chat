import { Link, Navigate } from 'react-router-dom'
import { ArrowRightIcon, SparklesIcon } from '@heroicons/react/24/solid'
import Header from '../components/Header'
import DownloadBottomNav from '../components/DownloadBottomNav'
import ApkDownloadMachine from '../components/ApkDownloadMachine'
import AmbientBackground from '../components/AmbientBackground'
import { isAppInstalled } from '../lib/appDownloads'
import { useAuth } from '../lib/authContextState'

// The public download surface. There is exactly one download option: the live
// release card below, which resolves the latest signed APK through the in-app
// `/api/apk/*` endpoints and verifies it against the published SHA-256. There is
// no store shortcut, no mirror list and no Apple/iPhone alternative, and the
// publishing repository, owner and release host are never exposed.
export default function DownloadPage() {
  const { user } = useAuth()

  // An installed copy has nothing to download, so a stale link or bookmark to
  // this website page is bounced straight into the app (signed in) or the public
  // landing (guest) instead of offering the installer again.
  if (isAppInstalled()) {
    return <Navigate to={user ? '/app' : '/'} replace />
  }

  return (
    <div className="relative min-h-dvh bg-background pb-24 text-foreground sm:pb-20">
      <AmbientBackground seed={41} />
      <Header />

      <main className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-6 lg:px-8">
        <Link to="/" className="text-sm font-medium text-primary hover:underline">
          Back to Nexus Chat
        </Link>

        <section className="mt-6 max-w-3xl chat-enter">
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-primary/10 px-3 py-1 text-sm text-primary">
            <SparklesIcon className="h-4 w-4" />
            Free to use — no subscriptions or in-app purchases
          </span>
          <h1 className="mt-5 text-4xl font-bold leading-[1.05] sm:text-5xl">Get Nexus Chat</h1>
          <p className="mt-4 text-lg leading-8 text-muted-foreground">
            Download the signed Android release below and verify it against its published SHA-256. On
            Windows, macOS, Linux, iPhone or iPad, open Nexus Chat in any modern browser with your account.
          </p>
        </section>

        <ApkDownloadMachine className="mt-8" />

        <section className="mt-10">
          <Link
            to="/login"
            className="inline-flex items-center justify-center gap-2 rounded-full border border-border bg-muted px-5 py-3 font-semibold text-foreground transition hover:bg-muted/80"
          >
            Open the web app <ArrowRightIcon className="h-4 w-4" />
          </Link>
        </section>

        <section className="mt-10" aria-labelledby="included-heading">
          <h2 id="included-heading" className="text-lg font-semibold">
            What you get
          </h2>
          <ul className="mt-4 grid grid-cols-1 gap-3 text-sm leading-6 text-muted-foreground sm:grid-cols-2">
            <li>• Secure sign-in with your Nexus member number</li>
            <li>• Encrypted chats, media sharing and voice calls</li>
            <li>• Cross-device messaging that stays in sync</li>
            <li>• 5 GB of file storage included on every account</li>
            <li>• Wallpaper and appearance customization</li>
            <li>• Free forever — no payments and no paid tiers</li>
          </ul>
        </section>
      </main>

      <footer className="border-t border-border py-6">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4 text-sm text-muted-foreground sm:px-6 lg:px-8">
          <Link to="/privacy" className="transition hover:text-foreground">Privacy Policy</Link>
          <span aria-hidden="true">·</span>
          <Link to="/terms" className="transition hover:text-foreground">Terms of Service</Link>
          <span aria-hidden="true">·</span>
          <Link to="/delete-account" className="transition hover:text-foreground">Delete account</Link>
        </div>
      </footer>

      <DownloadBottomNav />
    </div>
  )
}
