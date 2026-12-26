import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/query-client.js";
import App from "./App.jsx";
import { initializeNativeNotifications } from "./lib/nativeNotifications.js";
import "./index.css";

document.documentElement.classList.remove("dark");

if (import.meta.env.DEV && "serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations()
    .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
    .catch(() => undefined)
  if ("caches" in window) {
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("nexus-chat-")).map((key) => caches.delete(key))))
      .catch(() => undefined)
  }
}

// A lazy route or component can fail to load when a stale cached index.html
// still references a content-hashed chunk that a later deploy replaced. Vite
// reports this as `vite:preloadError`; reloading once fetches the current
// document and its matching asset hashes, so the app heals itself instead of
// collapsing into the error boundary. A short guard prevents a reload loop when
// the asset is genuinely unavailable.
const CHUNK_RELOAD_KEY = "nexus:chunk-reload-at";
const CHUNK_RELOAD_GUARD_MS = 10000;

window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  let lastAttempt = 0;
  try {
    lastAttempt = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0;
  } catch {
    // Storage can be unavailable in privacy modes; treat as no guard.
  }
  if (Date.now() - lastAttempt < CHUNK_RELOAD_GUARD_MS) return;
  try {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // Ignore — the reload below still runs.
  }
  window.location.reload();
});

if (import.meta.env.PROD) {
  const manifest = document.createElement("link")
  manifest.rel = "manifest"
  manifest.href = "/manifest.webmanifest"
  document.head.appendChild(manifest)
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  // A new deploy swaps the content-hashed bundles behind the same URLs, so a
  // client that keeps a live service worker can otherwise boot the *previous*
  // build for a whole session (the "stale boot"). When the freshly checked
  // worker takes control, reload once so the page adopts the new bundle and its
  // matching asset hashes. A first-ever install has no controller yet, so it is
  // left alone and a cold first load never double-renders.
  if (navigator.serviceWorker.controller) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    });
  }

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      // Check for a new worker on every boot rather than waiting for the
      // browser's own (often 24h) update timer.
      .then((registration) => registration.update().catch(() => undefined))
      .catch(() => {
        console.warn("Service worker registration failed");
      });
  });
}

// Runs before render so a notification that launched the app is buffered rather
// than lost. It is a no-op on the web.
void initializeNativeNotifications()

createRoot(document.getElementById("root")).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>
);

// Hand the native splash off to the first painted web frame. Capacitor's
// launchAutoHide timer stays on as the fail-safe, so even a thrown error or a
// stuck bundle still reveals the app; hiding here only *shortens* the splash on
// warm starts. The inline #root shell in index.html and this React tree share
// the same background, so the reveal is seamless rather than a white flash.
if (globalThis.Capacitor?.isNativePlatform?.()) {
  requestAnimationFrame(() => {
    try {
      const splash = globalThis.Capacitor?.Plugins?.SplashScreen;
      if (splash && typeof splash.hide === "function") {
        Promise.resolve(splash.hide({ fadeOutDuration: 180 })).catch(() => {});
      }
    } catch {
      // The native launchAutoHide timer remains the backstop.
    }
  });
}
