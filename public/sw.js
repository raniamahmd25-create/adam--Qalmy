/* global self */
/* Service Worker for Qalami Background Push Notifications */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {
      title: 'إشعار جديد من منصة قلمي',
      body: event.data ? event.data.text() : 'لديك تحديث جديد في الموقع',
    };
  }

  const title = payload.title || 'إشعار جديد من منصة قلمي';
  const body = payload.body || 'لديك تحديث جديد في منصة قلمي التعليمية';

  const options = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag || `qalami_${Date.now()}`,
    renotify: true,
    vibrate: [180, 90, 180],
    dir: 'rtl',
    lang: 'ar',
    data: payload,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const payload = (notification && notification.data) || {};
  const action = event.action || 'open';
  notification.close();

  const targetUrl = payload.url || '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            return client.focus().then((focused) => {
              try {
                focused.postMessage({
                  type: 'qalami_push_action',
                  action,
                  payload,
                });
              } catch {
                // ignore
              }
              return focused;
            });
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
