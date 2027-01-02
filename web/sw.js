// Service worker: giữ mọi tệp làm nên trang trên máy, để mất mạng vẫn mở được, và mỗi lần đổi bản là đổi trọn gói.
// @scar SCAR-SW-01 | Đau: tra MANIFEST[f] dính prototype key | Bẫy: đọc thẳng MANIFEST[f]
// @reflex Luôn tra qua lookupManifest() có Object.hasOwn | Canh: tests/publish.test.js
// @scar SCAR-SW-02 | Đau: giữ content-encoding/length cũ gây lỗi giải mã | Bẫy: sao chép nguyên Headers
// @reflex Chỉ truyền content-type + CSP mới hoặc xoá header mã hoá; cấm COOP, Origin-Agent-Cluster ở index.html: GitHub Pages không gửi được nên rời bản cũ là đổi tiến trình, mất history.state | Canh: tests/publish.test.js, tests/e2e/tabs-dist-a11y.cjs
// @scar SCAR-SW-03 | Đau: trộn tệp hai bản khi deploy dở dang | Bẫy: bỏ kiểm SHA-256
// @reflex Đối chiếu đủ 8 byte đầu SHA-256 từng tệp với MANIFEST | Canh: tests/publish.test.js
// Không đụng tới nến (io/blocks.js lo) và không đụng tới sàn. tools/stamp.mjs điền lúc đăng: FILES là đường dẫn -> mã băm của nội dung,
// CSP là chính sách kết nối của trang.
/*! @inject:manifest:start */
const FILES = {}, CSP = '';
/*! @inject:manifest:end */
/** @type {ServiceWorkerGlobalScope} */
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));
/** @type {Record<string, string>} */
const MANIFEST = FILES;
const HOME = new URL('./', sw.location.href).href, box = () => caches.open('trang');
/** @param {string} f */
const lookupManifest = f => (Object.hasOwn(MANIFEST, f) ? MANIFEST[f] : undefined);
/** @param {string} f */
const key = f => `${HOME}${f}?${lookupManifest(f) ?? ''}`;

/** @param {string} f @returns {Promise<Response>} */
async function pull(f) {
  const want = lookupManifest(f);
  if (!want) throw new Error(`${f} không có trong danh mục bản này`);
  for (const cache of /** @type {const} */ (['default', 'reload'])) { // reload: bỏ qua bản trình duyệt đang nhớ tạm
    const res = await fetch(HOME + f, { cache, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) continue;
    const body = await res.arrayBuffer(), sum = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    if (Array.from(sum.subarray(0, 8), b => b.toString(16).padStart(2, '0')).join('') === want) return new Response(body, { headers: { 'content-type': res.headers.get('content-type') ?? '' } });
  }
  throw new Error(`${f} trên máy chủ không phải của bản này`);
}
sw.oninstall = e => {
  // Lời hỏi sàn và kho nến không cần qua đây. Nói trước thì trình duyệt khỏi đánh thức service worker 2 giây một lần (mới có Chrome hiểu).
  const routed = e.addRoutes?.([`${HOME}data/*`, 'https://data-api.binance.vision/*'].map(urlPattern => ({ condition: { urlPattern }, source: /** @type {const} */ ('network') }))).catch(() => {});
  e.waitUntil(Promise.all([routed, fill()]));
};
async function fill() {
  const c = await box();
  await Promise.all(Object.keys(MANIFEST).map(async f => { if (!await c.match(key(f))) await c.put(key(f), await pull(f)); }));
}
// Tới đây là không còn tab nào chạy bản trước, hoặc người dùng vừa bấm dùng bản mới.
sw.onactivate = e => e.waitUntil((async () => {
  const c = await box(), want = new Set(Object.keys(MANIFEST).map(key));
  for (const r of await c.keys()) if (r.url.startsWith(HOME) && !want.has(r.url)) await c.delete(r); // cùng tên miền có thể còn trang khác
})());
// Trang nhắn 'đổi' khi người dùng bấm dùng bản mới; nhắn 'đổi nếu một mình' lúc vừa mở, khi chưa ai làm gì. Trả lời: có đổi không.
sw.onmessage = e => e.waitUntil((async () => {
  const alone = async () => (await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(c => c.url.startsWith(HOME)).length < 2;
  const go = e.data === 'đổi' || (e.data === 'đổi nếu một mình' && await alone()); // người dùng đã bấm thì đổi ngay, khỏi đếm tab: lúc máy bận, đếm mất vài giây
  e.ports[0]?.postMessage(go);
  if (go) await sw.skipWaiting();
})());

/** Tệp giữ trên máy bị mất thì chỉ nhận đúng tệp của bản này từ máy chủ; không có thì thôi, để trang báo lỗi chứ không trộn hai bản.
 * @param {string} f */
const take = async f => await box().then(c => c.match(key(f))).catch(() => null) ?? pull(f);
/** Worker chỉ theo chính sách gửi kèm tệp của nó. Gắn lúc trả chứ không lúc cất: tệp không đổi thì bản sau dùng lại, mà chính sách có thể đã đổi.
 * @param {string} f */
const seal = async f => {
  const res = await take(f), html = f === 'index.html', headers = { 'content-type': res.headers.get('content-type') ?? '', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' };
  if (html || f === 'js/worker.js') Object.assign(headers, { 'content-security-policy': html ? `${CSP ? `${CSP}; ` : ''}frame-ancestors 'none'` : CSP, 'cross-origin-embedder-policy': 'require-corp' }, html ? { 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), hid=(), serial=(), display-capture=(), browsing-topics=()', 'x-frame-options': 'DENY' } : {});
  return new Response(res.body, { headers });
};
sw.onfetch = e => {
  const f = e.request.url.slice(HOME.length).split(/[?#]/)[0] || 'index.html';
  if (e.request.method === 'GET' && e.request.url.startsWith(HOME) && Object.hasOwn(MANIFEST, f)) e.respondWith(seal(f));
};
