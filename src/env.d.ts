// Browser-visible Supabase configuration. `vite.config.js` always injects these
// four keys through `define`, so they are typed as strings: they exist on
// `import.meta.env` even when unset (an unset value is an empty string).
// Values never hardcoded here; see docs/supabase-auth-setup.md for the contract.
interface ImportMetaEnv {
  /** Supabase project URL, e.g. `https://<project-ref>.supabase.co`. */
  readonly VITE_SUPABASE_URL: string;
  /** Public anon key (legacy `eyJ...` JWT) used to build the browser client. */
  readonly VITE_SUPABASE_ANON_KEY: string;
  /** Public publishable key (`sb_publishable_...`), the current key format. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string;
  /** Supabase project ref; derived from `VITE_SUPABASE_URL` when not set. */
  readonly VITE_SUPABASE_PROJECT_ID: string;
  /**
   * Base WebSocket URL of the self-hosted realtime (Centrifugo) server, e.g.
   * `wss://rt.example.com/connection/websocket`. Empty keeps the opt-in realtime
   * transport inert, leaving Supabase Realtime signalling as the only path.
   */
  readonly VITE_REALTIME_URL: string;
  /**
   * Base WebSocket URL of the self-hosted Node/TypeScript signalling backend
   * (backend/), e.g. `wss://signaling.example.com`. Empty keeps the backend
   * adapter inert, leaving Supabase Realtime as the active signalling path.
   */
  readonly VITE_SIGNALING_URL: string;
  // Download + release-channel metadata. `vite.config.js` injects these too, so
  // they exist on `import.meta.env` (empty string when unconfigured) and the
  // download dropdown hides any channel that has no real URL.
  /** Direct APK URL, e.g. `https://cdn.example.com/app-release.apk`. */
  readonly VITE_ANDROID_APK_URL: string;
  /** Google Play listing URL. */
  readonly VITE_PLAY_STORE_URL: string;
  /** Apple App Store listing URL. */
  readonly VITE_APP_STORE_URL: string;
  /** GitHub `owner/repo` whose Releases publish the signed APK. */
  readonly VITE_APP_REPO: string;
  /** Running app version, injected by the release workflow from the git tag. */
  readonly VITE_APP_VERSION: string;
  /** Optional mirrors; each is shown only when a real https URL is set. */
  readonly VITE_FDROID_URL: string;
  readonly VITE_IZZY_URL: string;
  readonly VITE_CODEBERG_URL: string;
  readonly VITE_SOURCEFORGE_URL: string;
  readonly VITE_UPTODOWN_URL: string;
  /** Official website URL; defaults to `https://www.nexus-chat-world.com`. */
  readonly VITE_SITE_URL: string;
  readonly [key: string]: string | undefined;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
