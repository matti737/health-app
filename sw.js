// Service worker: makes the app open offline and keeps all its files on one version.
//
// Each VERSION has its own cache holding a complete, matching set of the app's files, fetched fresh from the
// server (never from the browser's HTTP cache, which GitHub Pages lets keep files for 10 minutes).
// The app is always served from that one cache, so old and new files can never be mixed.
// A new version arrives when sw.js changes: the deploy workflow stamps VERSION with the commit id automatically.
// Other sites (Claude API, Open Food Facts) are never cached here.
const VERSION = 'dev';
const CACHE = 'health-' + VERSION;
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/db.js', './js/util.js', './js/backup.js', './js/target.js', './js/claude.js',
  './js/food.js', './js/off.js', './js/weight.js', './js/exercise.js', './js/physio.js', './js/sheets.js', './js/areas.js', './js/workout.js', './js/strava.js',
  './js/vendor/free-exercise-db.json',
  // Barcode reader for phones whose Chrome can't read barcodes itself (about 1 MB, kept for offline scanning).
  './js/vendor/barcode-detector.js', './js/vendor/zxing_reader.wasm',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('health-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Opening the app (any #tab) always gets this version's index.html.
    const hit = await cache.match(req.mode === 'navigate' ? './index.html' : req, { ignoreSearch: true });
    return hit || fetch(req);
  })());
});
