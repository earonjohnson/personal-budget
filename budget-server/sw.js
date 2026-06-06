// Earon's Budget — Service Worker
// Handles background push notifications from Railway server

const CACHE = 'earon-budget-v2';

self.addEventListener('install', e => {
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', e => {
  e.respondWith(
    caches.match(e.request).then(r => r || fetch(e.request))
  );
});

// Handle push from Railway server
self.addEventListener('push', e => {
  let data = { title: "Earon's Budget", body: 'You have a budget update' };
  if (e.data) {
    try { data = JSON.parse(e.data.text()); } catch(err) {
      data.body = e.data.text();
    }
  }
  e.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      vibrate: [100, 50, 100, 50, 100],
      tag: data.tag || 'budget-alert',   // prevents duplicate stacking
      renotify: true,
      data: { url: data.url || '/' }
    })
  );
});

// Tap notification → open app
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      // If app is already open, focus it
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          return client.focus();
        }
      }
      // Otherwise open it
      if (clients.openWindow) return clients.openWindow(e.notification.data.url || '/');
    })
  );
});
