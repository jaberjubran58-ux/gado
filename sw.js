// Gado service worker — v4 (إشعارات فقط، بلا كاش لملفات الواجهة)
try { importScripts('config.js'); } catch {}
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(clients.claim()); });
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  const markDelivered = (async () => {
    try {
      if (d.recipient_id && typeof SUPABASE_URL !== 'undefined') {
        await fetch(SUPABASE_URL + '/rest/v1/chat_messages?recipient_id=eq.' + d.recipient_id + '&delivered_at=is.null', {
          method: 'PATCH',
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({ delivered_at: new Date().toISOString() })
        });
      }
    } catch {}
  })();
  const badge = (async () => { try { if (navigator.setAppBadge) await navigator.setAppBadge(); } catch {} })();
  e.waitUntil(Promise.all([markDelivered, badge, self.registration.showNotification(d.title || 'Gado', {
    body: d.body || 'رسالة جديدة', icon: 'icon.png', badge: 'icon.png',
    vibrate: [200, 100, 200], tag: 'gado-msg', renotify: true
  })]));
});
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.openWindow('./')); });
