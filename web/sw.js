// Service worker: giữ mọi tệp làm nên trang trên máy, để mất mạng vẫn mở được, và mỗi lần đổi bản là đổi trọn gói.
// Không đụng tới nến (io/blocks.js lo) và không đụng tới sàn. tools/stamp.mjs điền lúc đăng: FILES là đường dẫn -> mã băm của nội dung,
// CSP là chính sách kết nối của trang.
//
// Một bản chỉ được nhận khi có đủ mọi tệp đúng mã băm. Máy chủ hay trạm trung chuyển còn trả vài tệp của bản khác thì bỏ, lần sau thử lại,
// và người xem vẫn dùng bản cũ còn nguyên vẹn. Tệp cất theo mã băm nên tệp nào không đổi thì không phải tải lại.
const FILES = {}, CSP = '';
/** @type {ServiceWorkerGlobalScope} */
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));
/** @type {Record<string, string>} */
const MANIFEST = FILES;
const HOME = new URL('./', sw.location.href).href, box = () => caches.open('trang');
/** @param {string} f */
const key = f => `${HOME}${f}?${MANIFEST[f] ?? ''}`;

/** @param {string} f @returns {Promise<Response>} */
async function pull(f) {
  for (const cache of /** @type {const} */ (['default', 'reload'])) { // reload: bỏ qua bản trình duyệt đang nhớ tạm
    const res = await fetch(HOME + f, { cache });
    if (!res.ok) continue;
    const body = await res.arrayBuffer(), sum = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    if (Array.from(sum.subarray(0, 8), b => b.toString(16).padStart(2, '0')).join('') === MANIFEST[f]) return new Response(body, { headers: { 'content-type': res.headers.get('content-type') ?? '' } });
  }
  throw new Error(`${f} trên máy chủ không phải của bản này`);
}
sw.oninstall = e => {
  // Lời hỏi sàn và kho nến không cần qua đây. Nói trước thì trình duyệt khỏi đánh thức service worker 2 giây một lần (mới có Chrome hiểu).
  e.addRoutes?.([`${HOME}data/*`, 'https://data-api.binance.vision/*'].map(urlPattern => ({ condition: { urlPattern }, source: /** @type {const} */ ('network') }))).catch(() => {});
  e.waitUntil(fill());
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
const seal = async f => { const res = await take(f); return new Response(res.body, { headers: { 'content-type': res.headers.get('content-type') ?? '', 'content-security-policy': CSP } }); };
sw.onfetch = e => {
  const f = e.request.url.slice(HOME.length).split(/[?#]/)[0] || 'index.html';
  if (e.request.method === 'GET' && e.request.url.startsWith(HOME) && Object.hasOwn(MANIFEST, f)) e.respondWith(f === 'js/worker.js' ? seal(f) : take(f));
};
