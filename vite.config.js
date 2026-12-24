import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";

import { cloudflare } from "@cloudflare/vite-plugin";

// The app version to report when the release workflow has not baked one in.
// Only a tagged release build sets VITE_APP_VERSION, so the ordinary web build
// (Vercel, local dev) falls back to this package version instead of showing
// "Unknown". Keep it in step with the newest release tag.
const APP_VERSION_FALLBACK = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
).version;

// The Supabase project ref is the `https://<ref>.supabase.co` subdomain. Deriving
// it means a deployment that only sets SUPABASE_URL still exposes a usable
// VITE_SUPABASE_PROJECT_ID instead of an empty string.
function projectRefFromUrl(url) {
  const match = String(url || "").match(/^https?:\/\/([a-z0-9]+)\.supabase\.(?:co|in)/i);
  return match ? match[1] : "";
}

// The browser client must target the same Supabase project as the /api functions,
// which use the integration-managed SUPABASE_URL. Prefer those values over any
// stale VITE_SUPABASE_* overrides so sign-in and email-code flows never split.
// The full VITE_SUPABASE_* set is derived here and injected through `define` so
// the browser bundle never depends on which alias the environment happened to set.
function resolveSupabaseClientEnv(mode) {
  const env = loadEnv(mode, process.cwd(), "");
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || "";
  const anonKey =
    env.SUPABASE_ANON_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.SUPABASE_PUBLISHABLE_KEY ||
    "";
  return {
    url,
    anonKey,
    projectId: env.VITE_SUPABASE_PROJECT_ID || env.SUPABASE_PROJECT_ID || projectRefFromUrl(url),
  };
}

function resolveAppwriteClientEnv(mode) {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    endpoint: env.VITE_APPWRITE_ENDPOINT || process.env.VITE_APPWRITE_ENDPOINT || "",
    projectId: env.VITE_APPWRITE_PROJECT_ID || process.env.VITE_APPWRITE_PROJECT_ID || "",
    authProvider: env.VITE_AUTH_PROVIDER || process.env.VITE_AUTH_PROVIDER || "supabase",
  };
}

// The opt-in Centrifugo transport. `VITE_REALTIME_URL` is the browser-safe
// `wss://…/connection/websocket` endpoint of the self-hosted realtime server.
// It lives in this `define` block so every deployment mode (dev server, preview,
// production build) resolves the same value; an empty or malformed override
// falls back to an empty string, which keeps the realtime client inert and
// leaves the default Supabase Realtime signalling untouched.
function resolveRealtimeClientEnv(mode) {
  const env = loadEnv(mode, process.cwd(), "");
  const raw = String(env.VITE_REALTIME_URL || process.env.VITE_REALTIME_URL || "").trim();
  return { url: /^wss?:\/\/\S+$/i.test(raw) ? raw : "" };
}

// The opt-in Node/TypeScript signalling backend (backend/). `VITE_SIGNALING_URL`
// is the browser-safe `ws(s)://…` endpoint of the WebSocket signalling server.
// Declared in `define` so every mode resolves the same value; an empty or
// malformed override falls back to an empty string, which keeps the backend
// adapter inert and leaves the default Supabase Realtime signalling untouched.
function resolveSignalingClientEnv(mode) {
  const env = loadEnv(mode, process.cwd(), "");
  const raw = String(env.VITE_SIGNALING_URL || process.env.VITE_SIGNALING_URL || "").trim();
  return { url: /^wss?:\/\/\S+$/i.test(raw) ? raw : "" };
}

// Release-channel metadata for the Android update checker and the download
// dropdown. `VITE_APP_REPO` is the "owner/repo" whose GitHub Releases are
// polled; a malformed value falls back to the default so the checker never
// targets a broken path. `VITE_APP_VERSION` is the git tag the release workflow
// bakes into the bundle. The store/APK/mirror URLs are passed through only when
// they are real https URLs, so an unconfigured channel is hidden instead of
// shown as a dead link.
const DEFAULT_APP_REPO = "tomjoneswoodward47-cyber/Nexus-Chat";

function httpUrl(value) {
  const raw = String(value || "").trim();
  return /^https?:\/\/\S+$/i.test(raw) ? raw : "";
}

function resolveAppReleaseEnv(mode) {
  const env = loadEnv(mode, process.cwd(), "");
  const pick = (key) => env[key] || process.env[key] || "";
  const repo = String(pick("VITE_APP_REPO")).trim();
  // A tagged release build injects VITE_APP_VERSION from the git tag; every
  // other build (Vercel, local dev) falls back to the package version so the
  // reported version is never empty.
  const version = String(pick("VITE_APP_VERSION")).trim() || APP_VERSION_FALLBACK;
  return {
    repo: /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : DEFAULT_APP_REPO,
    version,
    androidApkUrl: httpUrl(pick("VITE_ANDROID_APK_URL")),
    playStoreUrl: httpUrl(pick("VITE_PLAY_STORE_URL")),
    appStoreUrl: httpUrl(pick("VITE_APP_STORE_URL")),
    fdroidUrl: httpUrl(pick("VITE_FDROID_URL")),
    izzyUrl: httpUrl(pick("VITE_IZZY_URL")),
    codebergUrl: httpUrl(pick("VITE_CODEBERG_URL")),
    sourceforgeUrl: httpUrl(pick("VITE_SOURCEFORGE_URL")),
    uptodownUrl: httpUrl(pick("VITE_UPTODOWN_URL")),
    siteUrl: httpUrl(pick("VITE_SITE_URL")),
  };
}

export default defineConfig(({ mode }) => {
  const supabaseClientEnv = resolveSupabaseClientEnv(mode);
  const appwriteClientEnv = resolveAppwriteClientEnv(mode);
  const realtimeClientEnv = resolveRealtimeClientEnv(mode);
  const signalingClientEnv = resolveSignalingClientEnv(mode);
  const appReleaseEnv = resolveAppReleaseEnv(mode);
  return {
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(supabaseClientEnv.url),
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(supabaseClientEnv.anonKey),
    // Publishable key is the current name for the browser-safe key; keep both
    // names in sync so older checks that read either one agree.
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(supabaseClientEnv.anonKey),
    "import.meta.env.VITE_SUPABASE_PROJECT_ID": JSON.stringify(supabaseClientEnv.projectId),
    "import.meta.env.VITE_APPWRITE_ENDPOINT": JSON.stringify(appwriteClientEnv.endpoint),
    "import.meta.env.VITE_APPWRITE_PROJECT_ID": JSON.stringify(appwriteClientEnv.projectId),
    "import.meta.env.VITE_AUTH_PROVIDER": JSON.stringify(appwriteClientEnv.authProvider),
    "import.meta.env.VITE_REALTIME_URL": JSON.stringify(realtimeClientEnv.url),
    "import.meta.env.VITE_SIGNALING_URL": JSON.stringify(signalingClientEnv.url),
    // Release channel + download mirrors, used by the update checker and the
    // download dropdown. An empty mirror value hides that channel entirely.
    "import.meta.env.VITE_APP_REPO": JSON.stringify(appReleaseEnv.repo),
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(appReleaseEnv.version),
    "import.meta.env.VITE_ANDROID_APK_URL": JSON.stringify(appReleaseEnv.androidApkUrl),
    "import.meta.env.VITE_PLAY_STORE_URL": JSON.stringify(appReleaseEnv.playStoreUrl),
    "import.meta.env.VITE_APP_STORE_URL": JSON.stringify(appReleaseEnv.appStoreUrl),
    "import.meta.env.VITE_FDROID_URL": JSON.stringify(appReleaseEnv.fdroidUrl),
    "import.meta.env.VITE_IZZY_URL": JSON.stringify(appReleaseEnv.izzyUrl),
    "import.meta.env.VITE_CODEBERG_URL": JSON.stringify(appReleaseEnv.codebergUrl),
    "import.meta.env.VITE_SOURCEFORGE_URL": JSON.stringify(appReleaseEnv.sourceforgeUrl),
    "import.meta.env.VITE_UPTODOWN_URL": JSON.stringify(appReleaseEnv.uptodownUrl),
    // The official website URL, used by the download dropdown. Empty falls back
    // to the built-in production domain in the browser code.
    "import.meta.env.VITE_SITE_URL": JSON.stringify(appReleaseEnv.siteUrl),
  },
  plugins: [
    react(),
    cloudflare(),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react-dom') || id.includes('react-router')) return 'vendor'
            // Match the react package itself, not any package with "/react/" in
            // its path (e.g. @emoji-mart/react), which must stay with its owner.
            if (id.includes('node_modules/react/')) return 'vendor'
            if (id.includes('@tanstack')) return 'query'
            if (id.includes('@supabase')) return 'supabase'
            if (id.includes('framer-motion') || id.includes('next-themes')) return 'ui'
            if (id.includes('@heroicons') || id.includes('lucide-react')) return 'icons'
            if (id.includes('react-hook-form') || id.includes('@hookform') || id.includes('zod') || id.includes('input-otp')) return 'forms'
            if (id.includes('date-fns') || id.includes('class-variance-authority') || id.includes('clsx') || id.includes('tailwind-merge')) return 'util'
            if (id.includes('@radix-ui')) return 'radix'
            if (id.includes('@emoji-mart') || id.includes('emoji-mart')) return 'emoji'
            // Heavy, feature-specific libraries get their own chunks so a screen
            // that needs them does not inflate the entry bundle or first paint.
            if (id.includes('@vladmandic/face-api')) return 'face'
            if (id.includes('react-markdown') || id.includes('remark') || id.includes('rehype') || id.includes('micromark') || id.includes('mdast') || id.includes('hast') || id.includes('unist')) return 'markdown'
          }
        },
      },
    },
  },
  server: {
    port: 5173,
  },
  };
});
