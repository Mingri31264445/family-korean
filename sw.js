// 離線可用：網頁先抓新的，沒網路才用備份；Supabase 的資料不經過這裡。
const V = 'kkami-10';
const SHELL = ['./', 'config.js', 'cloud.js', 'vendor/supabase.js', 'manifest.webmanifest', 'icons/192.png', 'icons/512.png', 'icons/180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), own = u.origin === location.origin, font = /^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (e.request.method !== 'GET' || !(own || font)) return;
  const key = own ? u.origin + u.pathname : e.request; // 登入回來的 ?code= 不存進備份
  const save = r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(V).then(x => x.put(key, c))); } return r; };
  if (font) e.respondWith(caches.match(key).then(h => h || fetch(e.request).then(save)));
  else e.respondWith(fetch(e.request).then(save).catch(async () => (await caches.match(key)) || (await caches.match('./')) || Response.error()));
});
