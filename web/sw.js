// Service worker: giữ mọi tệp làm nên trang trên máy, để mất mạng vẫn mở được, và mỗi lần đổi bản là đổi trọn gói.
// Không đụng tới nến (io/blocks.js lo) và không đụng tới sàn. FILES do tools/stamp.mjs điền lúc đăng: đường dẫn -> mã băm của nội dung.
//
// Một bản chỉ được nhận khi có đủ mọi tệp đúng mã băm. Máy chủ hay trạm trung chuyển còn trả vài tệp của bản khác thì bỏ, lần sau thử lại,
// và người xem vẫn dùng bản cũ còn nguyên vẹn. Tệp cất theo mã băm nên tệp nào không đổi thì không phải tải lại.
const FILES = {};
const HOME = new URL('./', self.location).href, box = () => caches.open('trang'), key = f => `${HOME}${f}?${FILES[f]}`;

async function pull(f) {
  for (const cache of ['default', 'reload']) { // reload: bỏ qua bản trình duyệt đang nhớ tạm
    const res = await fetch(HOME + f, { cache }), body = await res.arrayBuffer(), sum = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    if (res.ok && Array.from(sum.subarray(0, 8), b => b.toString(16).padStart(2, '0')).join('') === FILES[f]) return new Response(body, { headers: { 'content-type': res.headers.get('content-type') ?? '' } });
  }
  throw new Error(`${f} trên máy chủ không phải của bản này`);
}
self.oninstall = e => e.waitUntil((async () => {
  const c = await box();
  await Promise.all(Object.keys(FILES).map(async f => { if (!await c.match(key(f))) await c.put(key(f), await pull(f)); }));
})());
// Tới đây là không còn tab nào chạy bản trước, hoặc người dùng vừa bấm dùng bản mới.
self.onactivate = e => e.waitUntil((async () => {
  const c = await box(), want = new Set(Object.keys(FILES).map(key));
  for (const r of await c.keys()) if (r.url.startsWith(HOME) && !want.has(r.url)) await c.delete(r); // cùng tên miền có thể còn trang khác
})());
// Trang nhắn 'đổi' khi người dùng bấm dùng bản mới; nhắn 'đổi nếu một mình' lúc vừa mở, khi chưa ai làm gì. Trả lời: có đổi không.
self.onmessage = e => e.waitUntil((async () => {
  const tabs = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(c => c.url.startsWith(HOME));
  const go = e.data === 'đổi' || (e.data === 'đổi nếu một mình' && tabs.length < 2);
  e.ports[0]?.postMessage(go);
  if (go) await self.skipWaiting();
})());

// Tệp giữ trên máy bị mất thì chỉ nhận đúng tệp của bản này từ máy chủ; không có thì thôi, để trang báo lỗi chứ không trộn hai bản.
self.onfetch = e => {
  const f = e.request.url.slice(HOME.length).split(/[?#]/)[0] || 'index.html';
  if (e.request.method === 'GET' && e.request.url.startsWith(HOME) && Object.hasOwn(FILES, f)) e.respondWith((async () => await (await box()).match(key(f)) ?? pull(f))());
};
