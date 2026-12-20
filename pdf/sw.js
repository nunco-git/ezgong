// 스마트 PDF 편집기 서비스 워커 — 한 번 열어 두면 인터넷 없이도 실행됩니다.
const V = 'sgpdf-v59';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'lib/pdf.min.mjs', 'lib/pdf.worker.min.mjs', 'lib/pdf-lib.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method === 'POST' && new URL(r.url).pathname.endsWith('/share')) {     // 다른 앱에서 [공유 → 스마트 PDF 편집기]로 보낸 파일
    e.respondWith((async () => {
      try {
        const fd = await r.formData(), f = fd.get('file');
        if (f && f.size) { const c = await caches.open('sgpdf-share'); await c.put('shared-file', new Response(f, { headers: { 'X-Name': encodeURIComponent(f.name || 'shared.pdf'), 'Content-Type': f.type || 'application/pdf' } })); }
      } catch (err) {}
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  if (r.method !== 'GET') return;
  const u = new URL(r.url); if (u.origin !== location.origin) return;
  const isPage = r.mode === 'navigate' || u.pathname.endsWith('/index.html') || u.pathname.endsWith('/');
  if (isPage) {                                            // 화면 파일은 인터넷이 되면 최신, 안 되면 저장본
    e.respondWith(fetch(r).then(res => { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); return res; }).catch(() => caches.match(r).then(m => m || caches.match('index.html'))));
  } else {                                                 // 라이브러리·글꼴 정보 등은 저장본 우선
    e.respondWith(caches.match(r).then(m => m || fetch(r).then(res => { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); return res; })));
  }
});
