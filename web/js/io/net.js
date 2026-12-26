// Tải trọn một tệp của trang. Mạng yếu có thể treo mãi mà không báo lỗi, nên im lặng quá STALL thì bỏ và thử lại một lần.
const STALL = 20000, REST = 1000;
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const early = globalThis.early ?? {}, first = url => { const p = early[url]; delete early[url]; return p; }; // tệp mà guard.js đã xin sớm, dùng được một lần

// Chờ p tối đa ms mili giây, quá thì báo lỗi. Xong sớm thì dọn luôn hẹn giờ.
export function late(p, ms) {
  let timer;
  return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error('hết giờ')), ms); })]).finally(() => clearTimeout(timer));
}
// Chờ p, nhưng signal báo dừng thì thôi ngay. Bản thân p vẫn chạy tiếp: có thể còn chỗ khác cũng đang chờ nó.
export function until(p, signal) {
  if (!signal) return p;
  let off;
  const stop = new Promise((_, no) => { off = () => no(signal.reason); if (signal.aborted) off(); else signal.addEventListener('abort', off, { once: true }); });
  return Promise.race([stop, p]).finally(() => signal.removeEventListener('abort', off));
}

// Lỗi có mã 'stale': tệp trên máy chủ không khớp danh mục đang giữ, thường vì kho vừa có bản mới.
export const stale = () => Object.assign(new Error('Kho nến trên máy chủ đang được cập nhật. Hãy thử lại sau vài phút.'), { code: 'stale' });

// again: hỏng thì có thử lại không. init.signal báo dừng thì dừng ngay, không thử lại.
export async function pull(url, init, again = true) {
  const { signal } = init ?? {};
  signal?.throwIfAborted();
  try { return await once(url, init); } catch (e) {
    if (e.code === 'stale' || !again || signal?.aborted) throw e;
    await until(wait(REST), signal);
    return once(url, init);
  }
}

async function once(url, init) {
  const outer = init?.signal, stop = new AbortController(), quit = () => stop.abort(outer.reason);
  outer?.addEventListener('abort', quit, { once: true });
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALL); };
  try {
    alive();
    const res = await first(url) ?? await fetch(url, { ...init, signal: stop.signal });
    if (res.status === 404) throw stale();
    if (!res.ok) throw new Error(`máy chủ trả lời ${res.status}`);
    if (!res.body) return new Uint8Array(await res.arrayBuffer()); // câu trả lời rỗng (204), hoặc trình duyệt không cho đọc dần
    const parts = [], body = res.body.getReader();
    for (let r; !(r = await body.read()).done;) { alive(); parts.push(r.value); }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  } catch (e) {
    if (outer?.aborted) throw outer.reason;
    throw e.code === 'stale' ? e : new Error('Không tải được dữ liệu nến, có thể do mạng yếu. Hãy thử lại.', { cause: e });
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', quit);
  }
}
