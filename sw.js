const CACHE_NAME = 'ai-video-calc-v4.8-public-20261218';
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './css/v3.css',
  './vendor/supabase.min.js',
  './js/cloud-config.js',
  './js/cloud.js',
  './js/calculator.js',
  './js/pricing.js',
  './js/pricing.js?v=4.8.0',
  './js/projects.js',
  './js/app.js',
  './js/preferences.js',
  './data/pricing.json',
  './data/pricing.json?v=4.8.0',
  './manifest.webmanifest',
  './icons/ai-calc-logo.png',
  './icons/pwa-logo-v5-192.png',
  './icons/pwa-logo-v5-512.png'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('ai-video-calc-') && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  if (new URL(event.request.url).pathname.endsWith('/pricing.dreamina.local.json')) return;
  event.respondWith(fetch(event.request).then(response => {
    const copy = response.clone();
    caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)).catch(() => {});
    return response;
  }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html'))));
});
