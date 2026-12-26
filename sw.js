// Offline support. Every request checks with the server first (a quick "has it changed?"
// check), so a phone never mixes old and new files after an update. Saved copies are
// only used when there is no connection.
const CACHE = 'funds-v19';
const V = '19';
const ASSETS = [
  './',
  './index.html',
  `./styles.css?v=${V}`,
  `./app.js?v=${V}`,
  `./logic.js?v=${V}`,
  `./insights.js?v=${V}`,
  `./calendar.js?v=${V}`,
  `./chart.js?v=${V}`,
  `./plan.js?v=${V}`,
  `./suggest.js?v=${V}`,
  `./transfer.js?v=${V}`,
  `./qr.js?v=${V}`,
  `./keypad.js?v=${V}`,
  `./swipe.js?v=${V}`,
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's own cache so the saved copies are current.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    // Other apps share this address and its caches, so only clear our own.
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('funds-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Opening the app asks for all of its files together with the page, instead of in turns.
const PARTS = ASSETS.filter((url) => url.includes('?v=')).map((url) => new URL(url, self.location).href);
const early = new Map();
const check = (url) => fetch(new Request(url, { cache: 'no-cache', credentials: 'same-origin' }));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // A fresh request with cache: 'no-cache' makes the browser confirm with the server
  // instead of reusing a copy from its own cache.
  const answer = early.get(req.url) ?? check(req.url);
  early.delete(req.url);
  if (req.mode === 'navigate') {
    for (const url of PARTS) {
      early.set(url, check(url));
      early.get(url).catch(() => {}); // no connection: the saved copy below is used
    }
  }
  event.respondWith(
    answer
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req)
        .then((hit) => hit || caches.match(req, { ignoreSearch: true }))
        .then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined))
        .then((hit) => hit || new Response('Offline', { status: 503, statusText: 'Offline' }))),
  );
});
