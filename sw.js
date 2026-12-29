const SHELL = 'ritmika-shell-1', AUDIO = 'ritmika-audio';
const FILES = ['./', 'app.js', 'store.js', 'style.css', 'icon.png', 'manifest.webmanifest', 'catalog.json', 'recs.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ritmika-shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), root = new URL('./', self.registration.scope);
  if (e.request.method !== 'GET' || url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return;
  const path = url.pathname.slice(root.pathname.length);
  if (/^(saved|own)\//.test(path)) return e.respondWith(sound(e.request, url));
  e.respondWith(fetch(e.request).then(r => { if (r.ok && FILES.includes(path || './')) { const copy = r.clone(); e.waitUntil(caches.open(SHELL).then(c => c.put(path || './', copy))); } return r; })
    .catch(async () => await (await caches.open(SHELL)).match(path || './') || Response.error()));
});
// Плееру нужны куски файла (Range): вырезаем их из сохранённой копии
async function sound(req, url) {
  const hit = await (await caches.open(AUDIO)).match(url.href);
  if (!hit) return new Response(null, { status: 404 });
  const type = hit.headers.get('Content-Type') || 'audio/mpeg', blob = await hit.blob(), m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('Range') || '');
  if (!m || !(m[1] || m[2])) return new Response(blob, { headers: { 'Content-Type': type, 'Content-Length': blob.size, 'Accept-Ranges': 'bytes' } });
  const start = m[1] ? +m[1] : Math.max(0, blob.size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], blob.size - 1) : blob.size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${blob.size}` } });
  return new Response(blob.slice(start, end + 1), { status: 206, headers: { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${blob.size}`, 'Accept-Ranges': 'bytes' } });
}
