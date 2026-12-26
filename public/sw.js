const CACHE_NAME = 'nexus-chat-v9';
const APP_SHELL = ['/', '/index.html', '/manifest.webmanifest'];

// Precache the shell, but never let one unreachable entry (a transient offline
// start, a manifest hiccup) fail the whole install: a failed install leaves the
// previous worker serving the previous build, which is exactly the stale boot
// this worker is meant to replace.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => Promise.all(APP_SHELL.map((url) => cache.add(url).catch(() => undefined))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {}));
          }
          return response;
        })
        .catch(async () => {
          const cachedPage = await caches.match(request).catch(() => undefined)
          if (cachedPage) return cachedPage
          const appShell = await caches.match('/index.html').catch(() => undefined)
          return appShell || new Response('Nexus Chat is temporarily unavailable offline.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        })
    );
    return;
  }

  event.respondWith(
    caches.match(request)
      .catch(() => undefined)
      .then((cached) => cached || fetch(request))
      // A failed subresource (a content-hashed chunk, an image, an API call) is
      // surfaced as a genuine network error rather than a synthetic 503 body.
      // A 503 here masqueraded as the asset and produced a misleading "503" and
      // MIME-mismatch in the console; a real failure lets the browser reject the
      // dynamic import so Vite's `vite:preloadError` self-heal can fetch the
      // current document and its matching asset hashes.
      .catch(() => Response.error())
  );
});

// Routes a notification tap (or its "Open"/"Dismiss" action button) to the app.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const target = notificationUrl(event.notification.data && event.notification.data.url);
  event.waitUntil((async () => {
    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientList) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(target).catch(() => undefined);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

function notificationUrl(value) {
  try {
    const url = new URL(typeof value === 'string' ? value : '/app', self.location.origin);
    return url.origin === self.location.origin ? url.href : new URL('/app', self.location.origin).href;
  } catch {
    return new URL('/app', self.location.origin).href;
  }
}

// Renders a notification for a Web Push message so closed-app delivery keeps the
// same preview content and action buttons as in-app notifications.
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { title: 'Nexus Chat', body: event.data.text() };
  }

  event.waitUntil((async () => {
    const openClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (openClients.some((client) => client.visibilityState === 'visible' && client.focused)) return;

    await self.registration.showNotification(
      typeof payload.title === 'string' && payload.title ? payload.title : 'Nexus Chat',
      {
        body: typeof payload.body === 'string'
          ? payload.body
          : typeof payload.preview === 'string' ? payload.preview : 'You received a new message.',
        icon: typeof payload.icon === 'string' ? payload.icon : '/logo-192.png',
        badge: '/logo-192.png',
        tag: typeof payload.tag === 'string' ? payload.tag : undefined,
        renotify: false,
        timestamp: Number.isFinite(Number(payload.timestamp)) ? Number(payload.timestamp) : Date.now(),
        lang: 'en',
        dir: 'auto',
        data: {
          url: notificationUrl(payload.url),
          notificationId: typeof payload.id === 'string' ? payload.id : undefined,
          chatId: typeof payload.chatId === 'string' ? payload.chatId : undefined,
          type: typeof payload.type === 'string' ? payload.type : 'message',
        },
        actions: [
          { action: 'open', title: 'Open' },
          { action: 'dismiss', title: 'Dismiss' },
        ],
      },
    );
  })());
});
