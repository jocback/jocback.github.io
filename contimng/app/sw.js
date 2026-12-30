// 꿈꾸는콘티 PWA 서비스 워커 — 앱 파일을 미리 저장해서 인터넷이 없어도 열리게 한다.
// 20261231010402 는 tool/build_web.sh 가 빌드할 때마다 바꿔 넣는다 (새 배포 감지용).
const BUILD_ID = '20261231010402';
const APP_CACHE = 'conti-app-' + BUILD_ID;
const RUNTIME_CACHE = 'conti-runtime'; // 구글 글꼴 등 외부 파일 (배포가 바뀌어도 유지)

// 사파리에서 쓰지 않는 렌더러 변형·소스맵·라이선스 문서는 미리 받지 않는다 (필요하면 그때 받아 저장)
const SKIP = [/^canvaskit\/(chromium|webparagraph)\//, /^canvaskit\/(skwasm|wimp)/, /\.map$/, /NOTICES/, /flutter_service_worker\.js$/, /\.symbols$/, /\.last_build_id$/];
const SHELL = [
  './', 'index.html', 'flutter_bootstrap.js', 'manifest.json', 'favicon.png',
  'icons/Icon-192.png', 'icons/apple-touch-icon.png',
  'sqlite3.wasm', 'sqflite_sw.js', 'fonts/NotoSansKR-Regular.ttf', 'fonts/NotoSansKR-Bold.ttf',
];
// 항상 최신을 먼저 받아야 하는 파일 (새 배포를 알아채는 진입점)
const NETWORK_FIRST = [/\/$/, /index\.html$/, /flutter_bootstrap\.js$/, /manifest\.json$/, /version\.json$/];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    let entries = [];
    try {
      const res = await fetch('precache_manifest.json', { cache: 'no-store' });
      const manifest = await res.json();
      entries = manifest.entries.map((e) => e.url).filter((u) => !SKIP.some((r) => r.test(u)));
    } catch (e) {
      console.warn('precache_manifest.json 을 못 읽음', e);
    }
    // 한 파일이 실패해도 나머지는 저장되도록 하나씩 받는다
    await Promise.all([...new Set([...SHELL, ...entries])].map(async (u) => {
      try { await cache.add(new Request(u, { cache: 'reload' })); } catch (e) { console.warn('미리 저장 실패', u); }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('conti-app-') && key !== APP_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // S3 등 데이터 요청은 절대 캐시하지 않는다 (동기화가 항상 최신을 받도록)
  if (url.hostname.endsWith('amazonaws.com')) return;

  // 구글 글꼴(드문 한글·이모지): 한 번 받으면 저장해서 오프라인에서도 사용
  if (url.hostname === 'fonts.gstatic.com' || url.hostname === 'fonts.googleapis.com') {
    event.respondWith(cacheFirst(req, RUNTIME_CACHE));
    return;
  }

  // QR 스캔 라이브러리(zxing-wasm, 버전 고정 주소): 한 번 받으면 저장해서 오프라인에서도 사용
  if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/npm/zxing-wasm@')) {
    event.respondWith(cacheFirst(req, RUNTIME_CACHE));
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  if (req.mode === 'navigate' || NETWORK_FIRST.some((r) => r.test(url.pathname))) {
    event.respondWith(networkFirst(req));
  } else {
    event.respondWith(cacheFirst(req, APP_CACHE));
  }
});

async function cacheFirst(req, cacheName) {
  const cached = await caches.match(req, { ignoreSearch: true });
  if (cached) return cached;
  const res = await fetch(req);
  if (res.ok) {
    const cache = await caches.open(cacheName);
    cache.put(req, res.clone());
  }
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(APP_CACHE);
  try {
    // 예배 중 와이파이가 약하면 오래 기다리지 않고 저장된 걸 연다
    const res = await Promise.race([
      fetch(req, { cache: 'no-store' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
    ]);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const cached = await cache.match(req, { ignoreSearch: true }) || await cache.match('index.html');
    if (cached) return cached;
    throw e;
  }
}
