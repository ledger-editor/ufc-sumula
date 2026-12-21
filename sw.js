/* sw.js — Service Worker do Súmula UFC (Fase 4).
 *
 * Versionamento do shell: a versão do cache vive AQUI, no próprio sw.js.
 * Todo deploy de código sobe o CACHE (v5 → v6 → v7…). NÃO usar placeholder
 * substituído pelo build_web_data.py: o workflow diário só commita data/
 * e o manifesto de dados muda todo dia, o que rebaixaria o shell sem
 * necessidade. Ver README.md ("PWA").
 *
 * Atualização: o worker novo NÃO assume sozinho. Ele fica em "waiting" até
 * o usuário tocar no banner "Nova versão disponível — Recarregar", que
 * envia {type:'SKIP_WAITING'}; só aí ele chama skipWaiting() e, no
 * controllerchange, a página recarrega (js/main.js + js/ui.js).
 */
const CACHE = 'sumula-ufc-v31';
const SHELL = [
  './',
  './index.html',
  './css/style.css',
  './js/main.js',
  './js/state.js',
  './js/data.js',
  './js/models.js',
  './js/ui.js',
  './js/export.js',
  './js/router.js',
  './js/live.js',
  './js/valter.js',
  './js/legacy-bridge.js',
  './js/views/home.js',
  './js/views/events.js',
  './js/views/fighters.js',
  './js/views/rankings.js',
  './js/views/bridge.js',
  './js/views/forecast.js',
  './js/views/sim.js',
  './js/views/ideal.js',
  './js/views/lab.js',
  './js/views/xray.js',
  './js/views/studio.js',
  './js/views/games.js',
  './extras.js',
  './sherdog.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(SHELL).catch(() => {}))
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Data JSONs: network-first with cache fallback so updates arrive immediately when online
  if (url.pathname.includes('/data/')) {
    event.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // App shell: stale-while-revalidate
  event.respondWith(
    caches.match(req).then(cached => {
      const fresh = fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || fresh;
    })
  );
});
