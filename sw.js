// Offline support: the app shell and map are cached; questions are fetched fresh when online
// and fall back to the cached copy on the train.
const CACHE = 'brainfood-v10';
const SHELL = [
  './', 'index.html', 'styles.css', 'app.js', 'interactive.js', 'manifest.webmanifest',
  'vendor/d3-array.min.js', 'vendor/d3-geo.min.js', 'vendor/topojson-client.min.js',
  'data/countries-50m.json', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Wikipedia etc. handled by the app
  const fresh = /\/questions\/|\/app\.js$|\/interactive\.js$|\/styles\.css$|\/index\.html$|\/$/.test(url.pathname);
  if (fresh) {
    // network first, so new question batches and app updates show up right away
    e.respondWith(
      fetch(e.request).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
        .catch(() => caches.match(e.request, { ignoreSearch: true }))
    );
  } else {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })));
  }
});
