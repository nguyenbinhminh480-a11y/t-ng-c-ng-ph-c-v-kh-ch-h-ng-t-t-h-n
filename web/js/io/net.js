// Tải trọn một tệp của trang; mạng treo quá STALL sẽ huỷ và thử lại một lần.
import { ErrorCode, UserError, codedError, isErrorCode } from '../core/candles.js';

const STALL = 20000;
const REST = 1000;
const MAX_BYTES = 32 * 1024 * 1024;
/** @param {number} ms @returns {Promise<void>} */
const wait = ms => new Promise(ok => { setTimeout(ok, ms); });
/** @type {Record<string, Promise<Response | null>>} */
const early = globalThis.early ?? {};
/** @param {string | URL} url */
const first = url => {
  const key = String(url);
  const p = Object.hasOwn(early, key) ? early[key] : undefined;
  delete early[key];
  return p;
};

/** @template T @param {Promise<T>} p @param {number} ms @returns {Promise<T>} */
export function late(p, ms) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const timeout = new Promise((_, no) => {
    timer = setTimeout(() => no(new Error('hết giờ')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** @template T @param {Promise<T>} p @param {AbortSignal | null | undefined} signal @returns {Promise<T>} */
export function until(p, signal) {
  if (!signal) return p;
  /** @type {() => void} */
  let off = () => {};
  const stop = new Promise((_, no) => {
    off = () => no(signal.reason);
    if (signal.aborted) off();
    else signal.addEventListener('abort', off, { once: true });
  });
  return Promise.race([stop, p]).finally(() => signal.removeEventListener('abort', off));
}

/** @returns {CodedError} */
export const stale = () => codedError('Kho nến trên máy chủ đang được cập nhật. Hãy thử lại sau vài phút.', ErrorCode.STALE);

/** @param {string | URL} url @param {RequestInit} [init] @param {boolean} [again] @returns {Promise<Uint8Array<ArrayBuffer>>} */
export async function pull(url, init, again = true) {
  const { signal } = init ?? {};
  signal?.throwIfAborted();
  try {
    return await once(url, init);
  } catch (e) {
    if (isErrorCode(e, ErrorCode.STALE) || !again || signal?.aborted) throw e;
    await until(wait(REST), signal);
    return once(url, init);
  }
}

/** @param {string | URL} url @param {RequestInit} [init] @returns {Promise<Uint8Array<ArrayBuffer>>} */
async function once(url, init) {
  const outer = init?.signal;
  const stop = new AbortController();
  const signal = outer ? AbortSignal.any([outer, stop.signal]) : stop.signal;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(), STALL);
  };
  try {
    alive();
    const earlyRes = first(url);
    const res = (earlyRes ? await until(earlyRes, signal) : null) ?? await fetch(url, { redirect: 'error', credentials: 'omit', ...init, signal });
    if (res.status === 404) throw stale();
    if (!res.ok) throw new Error(`máy chủ trả lời ${res.status}`);
    if (!res.body) { const buf = await until(res.arrayBuffer(), signal); if (buf.byteLength > MAX_BYTES) throw new RangeError('tệp quá lớn'); return new Uint8Array(buf); }
    /** @type {Uint8Array<ArrayBuffer>[]} */
    const parts = []; let total = 0;
    const body = res.body.getReader();
    const drop = () => { body.cancel(signal.reason).catch(() => {}); };
    if (signal.aborted) drop();
    else signal.addEventListener('abort', drop, { once: true });
    try {
      for (let r; !(r = await until(body.read(), signal)).done;) {
        alive();
        total += r.value.byteLength; if (total > MAX_BYTES) { drop(); throw new RangeError('tệp quá lớn'); } parts.push(r.value);
      }
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener('abort', drop);
    }
    if (parts.length === 1 && parts[0]) return parts[0];
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.byteLength; }
    return out;
  } catch (e) {
    if (outer?.aborted) throw outer.reason;
    throw isErrorCode(e, ErrorCode.STALE) ? e : new UserError('Không tải được dữ liệu nến, có thể do mạng yếu. Hãy thử lại.', { cause: e });
  } finally {
    clearTimeout(timer);
  }
}
