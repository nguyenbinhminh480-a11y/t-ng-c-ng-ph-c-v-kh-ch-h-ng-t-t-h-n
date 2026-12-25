// Tải trọn một tệp của trang. Mạng yếu có thể treo mãi mà không báo lỗi, nên im lặng quá STALL thì bỏ và thử lại một lần.
const STALL = 20000, REST = 1000;
const wait = ms => new Promise(ok => setTimeout(ok, ms));

// Chờ p tối đa ms mili giây, quá thì báo lỗi. Xong sớm thì dọn luôn hẹn giờ.
export function late(p, ms) {
  let timer;
  return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error('hết giờ')), ms); })]).finally(() => clearTimeout(timer));
}

// Lỗi có mã 'stale': tệp trên máy chủ không khớp danh mục đang giữ, thường vì kho vừa có bản mới.
export const stale = () => Object.assign(new Error('Kho nến trên máy chủ đang được cập nhật. Hãy thử lại sau vài phút.'), { code: 'stale' });

const aborted = signal => signal?.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' });

export async function pull(url, init) {
  if (init?.signal?.aborted) throw aborted(init.signal);
  try { return await once(url, init); } catch (e) {
    if (e?.code === 'stale' || init?.signal?.aborted) throw e;
    await wait(REST);
    if (init?.signal?.aborted) throw aborted(init.signal);
    return once(url, init);
  }
}

async function once(url, init) {
  const outer = init?.signal;
  if (outer?.aborted) throw aborted(outer);
  const stop = new AbortController();
  const onAbort = () => stop.abort(aborted(outer));
  outer?.addEventListener('abort', onAbort, { once: true });
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALL); };
  try {
    alive();
    const res = await fetch(url, { ...init, signal: stop.signal });
    if (res.status === 404) throw stale();
    if (!res.ok) throw new Error(`máy chủ trả lời ${res.status}`);
    if (!res.body?.getReader) return new Uint8Array(await res.arrayBuffer());
    const parts = [], body = res.body.getReader();
    try {
      for (let r; !(r = await body.read()).done;) { alive(); parts.push(r.value); }
    } finally {
      body.releaseLock?.();
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  } catch (e) {
    if (outer?.aborted) throw aborted(outer);
    throw e?.code === 'stale' ? e : new Error('Không tải được dữ liệu nến, có thể do mạng yếu. Hãy thử lại.', { cause: e });
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }
}
