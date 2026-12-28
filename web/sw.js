const FILES = {}, CSP = '';
// Service worker giữ trọn một bản trang trên máy: chỉ nhận bản mới khi mọi tệp khớp mã băm SHA-256,
// gắn CSP cho phản hồi (kể cả worker.js) và đi thẳng mạng cho kho nến/Binance.

/** @type {ServiceWorkerGlobalScope} */
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));
/** @type {Record<string, string>} */
const MANIFEST = FILES;
const CACHE_NAME = 'trang';
const BINANCE_PATTERN = 'https://data-api.binance.vision/*';

/** @param {string} rel @param {string} sum */
const slot = (rel, sum) => new URL(`${rel}?v=${sum}`, sw.registration.scope).href;

/** @param {ArrayBuffer} buf @returns {Promise<string>} */
async function hash16(buf) {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest, 0, 8), b => b.toString(16).padStart(2, '0')).join('');
}

/** @param {ArrayBuffer} body @param {Response} src @returns {Response} */
function seal(body, src) {
  const headers = new Headers(src.headers);
  if (CSP) headers.set('Content-Security-Policy', CSP);
  return new Response(body, { status: src.status, statusText: src.statusText, headers });
}

/** @param {string} rel @param {string} sum @returns {Promise<Response>} */
async function pullVerified(rel, sum) {
  const res = await fetch(new URL(rel, sw.registration.scope), { cache: 'no-store' });
  if (!res.ok) throw new Error(`Không tải được tệp ${rel} (${res.status})`);
  const buf = await res.arrayBuffer();
  if (await hash16(buf) !== sum) throw new Error(`Tệp ${rel} không khớp mã băm bản mới`);
  return seal(buf, res);
}

/** @param {string} rel @param {string} sum @returns {Promise<Response>} */
async function serve(rel, sum) {
  const cache = await caches.open(CACHE_NAME);
  const key = slot(rel, sum);
  const hit = await cache.match(key);
  if (hit) {
    if (!CSP || hit.headers.get('Content-Security-Policy') === CSP) return hit;
    return seal(await hit.arrayBuffer(), hit);
  }
  const fresh = await pullVerified(rel, sum);
  await cache.put(key, fresh.clone());
  return fresh;
}

sw.oninstall = e => {
  e.waitUntil((async () => {
    if (e.addRoutes) {
      await e.addRoutes([
        { condition: { urlPattern: new URL('data/*', sw.registration.scope).href }, source: 'network' },
        { condition: { urlPattern: BINANCE_PATTERN }, source: 'network' },
      ]);
    }
    const entries = Object.entries(MANIFEST);
    if (!entries.length) return;
    const cache = await caches.open(CACHE_NAME);
    const staged = await Promise.all(entries.map(async ([rel, sum]) => {
      const key = slot(rel, sum);
      const hit = await cache.match(key);
      if (hit) {
        const buf = await hit.arrayBuffer();
        if (await hash16(buf) === sum && (!CSP || hit.headers.get('Content-Security-Policy') === CSP)) {
          return null;
        }
      }
      return /** @type {const} */ ([key, await pullVerified(rel, sum)]);
    }));
    await Promise.all(staged.map(item => (item ? cache.put(item[0], item[1]) : Promise.resolve())));
  })());
};

sw.onactivate = e => {
  e.waitUntil((async () => {
    const entries = Object.entries(MANIFEST);
    if (entries.length) {
      const keep = new Set(entries.map(([rel, sum]) => slot(rel, sum)));
      const cache = await caches.open(CACHE_NAME);
      const keys = await cache.keys();
      await Promise.all(keys.filter(req => !keep.has(req.url)).map(req => cache.delete(req)));
    }
    await sw.clients.claim();
  })());
};

sw.onmessage = e => {
  const port = e.ports[0];
  if (e.data === 'đổi') {
    e.waitUntil((async () => {
      await sw.skipWaiting();
      port?.postMessage(true);
    })());
  } else if (e.data === 'đổi nếu một mình') {
    e.waitUntil((async () => {
      const all = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (all.length <= 1) {
        await sw.skipWaiting();
        port?.postMessage(true);
      } else {
        port?.postMessage(false);
      }
    })());
  }
};

sw.onfetch = e => {
  if (e.request.method !== 'GET') return;
  const base = new URL(sw.registration.scope);
  const url = new URL(e.request.url);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  let rel = url.pathname.slice(base.pathname.length);
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const sum = MANIFEST[rel];
  if (!sum) return;
  e.respondWith(serve(rel, sum));
};
