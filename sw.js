const SHELL_CACHE = 'dans-library-shell-v22';
const MEDIA_CACHE = 'dans-library-media-v2';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './css/tokens.css',
  './css/base.css',
  './css/layout.css',
  './css/components.css',
  './js/app.js',
  './js/autolists.js',
  './js/crypto.js',
  './js/db.js',
  './js/importer.js',
  './js/metadata.js',
  './js/prefs.js',
  './js/scanner.js',
  './js/share-image.js',
  './js/state.js',
  './js/sync.js',
  './js/undo.js',
  './js/utils.js',
  './js/ui/catalog.js',
  './js/ui/cover.js',
  './js/ui/drawer.js',
  './js/ui/icons.js',
  './js/ui/modal-add.js',
  './js/ui/modal-autolist.js',
  './js/ui/modal-cover-picker.js',
  './js/ui/modal-settings.js',
  './js/ui/modal-share.js',
  './js/ui/paint-bar.js',
  './js/ui/rating.js',
  './js/ui/reading-strip.js',
  './js/ui/sidebar.js',
  './js/ui/tag-popover.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== MEDIA_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isCoverImageOrigin(url) {
  return (
    url.hostname.includes('covers.openlibrary.org') ||
    url.hostname.includes('books.google.') ||
    url.hostname.includes('gr-assets.com') ||
    url.hostname.includes('ssl-images-amazon.com') ||
    url.hostname.includes('media-amazon.com') ||
    url.hostname.includes('mzstatic.com') ||
    url.hostname.includes('pictures.abebooks.com') ||
    url.hostname.includes('images-us.bookshop.org')
  );
}

function isStaticCdnOrigin(url) {
  return (
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    url.hostname === 'cdn.jsdelivr.net' ||
    url.hostname === 'esm.sh'
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.hostname.endsWith('.turso.io')) return;

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  if (isCoverImageOrigin(url)) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then((cache) =>
        fetch(req)
          .then((res) => {
            if (res.ok || res.type === 'opaque') {
              cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => cache.match(req))
      )
    );
    return;
  }

  if (isStaticCdnOrigin(url)) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const networkFetch = fetch(req)
            .then((res) => {
              if (res.ok) {
                cache.put(req, res.clone());
              }
              return res;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
  }
});
