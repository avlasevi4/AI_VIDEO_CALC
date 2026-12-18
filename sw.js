const CACHE_NAME = 'ai-video-calc-v4.9-public-20261218-fx1';
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './css/app.css?v=4.9.0',
  './css/workspace.css',
  './css/workspace.css?v=4.9.0',
  './js/workspace.js',
  './js/workspace.js?v=4.9.0',
  './css/v3.css',
  './css/v3.css?v=4.9.0',
  './vendor/supabase.min.js',
  './vendor/supabase.min.js?v=4.9.0',
  './js/cloud-config.js',
  './js/cloud-config.js?v=4.9.0',
  './js/cloud.js',
  './js/cloud.js?v=4.9.0',
  './js/calculator.js',
  './js/calculator.js?v=4.9.0',
  './js/pricing.js',
  './js/pricing.js?v=4.9.0',
  './js/projects.js',
  './js/projects.js?v=4.9.0',
  './js/app.js',
  './js/app.js?v=4.9.1',
  './js/preferences.js',
  './js/preferences.js?v=4.9.0',
  './data/pricing.json',
  './data/pricing.json?v=4.9.0',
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
