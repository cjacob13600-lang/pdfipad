// Service worker : fonctionnement hors ligne.
// Changer VERSION à chaque mise à jour déployée pour forcer le renouvellement du cache.
const VERSION = 'pdfipad-v15';
const FILES = [
  './', 'index.html', 'oauth.html', 'manifest.webmanifest',
  'css/app.css', 'css/editor.css', 'css/viewers.css',
  'js/boot.js', 'js/config.js', 'js/auth.js', 'js/oauth-callback.js', 'js/drive.js', 'js/sync.js', 'js/gdrive.js',
  'js/app.js', 'js/store.js', 'js/ui.js', 'js/icons.js', 'js/pdfcore.js', 'js/convert.js', 'js/viewers.js', 'js/zip.js', 'js/browser.js',
  'js/pdf/editor.js', 'js/pdf/model.js', 'js/pdf/render.js', 'js/pdf/export.js', 'js/pdf/pages.js', 'js/pdf/library.js', 'js/pdf/snap.js',
  'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/pdf-lib.min.js', 'vendor/jszip.min.js', 'vendor/mammoth.browser.min.js', 'vendor/xlsx.full.min.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Cache d'abord (démarrage instantané, hors ligne), mise à jour en arrière-plan
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    return hit || (await net) || new Response('Hors ligne', { status: 503 });
  }));
});
