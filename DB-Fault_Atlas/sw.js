/* Fault Atlas service worker: makes the app open and work offline after the first visit.
 * Bump CACHE_VERSION whenever any file in APP_SHELL changes, so installed copies pick up the update. */
const CACHE_VERSION = 'fault-atlas-3.1.0';
const CACHE_NAME = CACHE_VERSION;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/knowledge.js',
  './js/core.js',
  './js/engines.js',
  './js/issues-relational.js',
  './js/issues-postgres-mysql.js',
  './js/issues-nosql.js',
  './js/issues-couchbase.js',
  './js/incidents.js',
  './js/rules.js',
  './js/rules-couchbase.js',
  './js/commands.js',
  './js/search.js',
  './js/features.js',
  './js/home.js',
  './js/architecture.js',
  './js/concepts.js',
  './js/concepts-advanced.js',
  './js/flow.js',
  './js/learn.js',
  './js/reference.js',
  './js/reference-postgres.js',
  './js/views-learn-flow.js',
  './js/views-reference.js',
  './js/app.js',
  './js/pwa.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).catch(() => {
      if (event.request.mode === 'navigate') return caches.match('./index.html');
      return Response.error();
    }))
  );
});
