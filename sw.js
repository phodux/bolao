// Guarda a "casca" do app para abrir rápido e funcionar offline.
// Resultados da Caixa não passam por aqui: ficam salvos pelo próprio app.
const CACHE = 'bolao-v2';
// o leitor de fotos (~40 MB) fica num cache próprio: baixa na primeira foto e não é apagado a cada versão do app
const CACHE_OCR = 'bolao-ocr-v1';
const SHELL = ['./', './index.html', './leitor.js', './jsqr.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== CACHE_OCR).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/ocr/')) {
    // arquivos do leitor não mudam: usa o guardado e só vai à rede se faltar
    e.respondWith(caches.open(CACHE_OCR).then(c => c.match(e.request).then(r => r || fetch(e.request).then(n => {
      if (n.ok) c.put(e.request, n.clone());
      return n;
    }))));
    return;
  }
  // rede primeiro (pega versão nova), cache se estiver offline
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
