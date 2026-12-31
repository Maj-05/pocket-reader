/* Pocket Reader service worker —— 缓存应用外壳，实现离线可用。 */
// Keep outside the old pocket-reader-* namespace: legacy workers purge it.
const scope = self.registration.scope
const prefix = 'pocket-reader:' + encodeURIComponent(scope) + ':v'
const CACHE = prefix + '10'
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
  './src/app.js', './src/styles/app.css',
  './src/core/book-search.js', './src/core/backup.js', './src/core/db.js', './src/core/epub.js', './src/core/txt.js',
  './src/core/source-engine.js', './src/core/opds.js'
].map(path => new URL(path, scope).href)

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', e => {
  const obsolete = key => key.startsWith(prefix) && key !== CACHE &&
    /^\d+$/.test(key.slice(prefix.length))
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(obsolete).map(key => caches.delete(key)))
  ).then(() => self.clients.claim()))
})

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET' || !SHELL.includes(req.url)) return
  // Never consult shared legacy caches or add runtime requests.
  const cached = () => caches.open(CACHE).then(cache => cache.match(req))
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(cached))
  } else {
    e.respondWith(cached().then(hit => hit || fetch(req)))
  }
})
