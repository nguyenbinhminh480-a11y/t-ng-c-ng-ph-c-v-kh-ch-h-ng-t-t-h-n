// Các tab khác đang mở cùng trang này: nhắn nhau (BroadcastChannel) và giành việc để không ai làm trùng (Web Locks).
// Trình duyệt thiếu cái nào thì mỗi tab tự lo, như thể chỉ có một mình.
/** @type {Map<string, Array<(body: unknown) => void>>} */
const ears = new Map();
/** @type {BroadcastChannel | null | undefined} */
let line;
let lifecycleWired = false;
function wireLifecycle() {
  if (lifecycleWired || typeof globalThis.addEventListener !== 'function') return;
  lifecycleWired = true;
  globalThis.addEventListener('pagehide', () => {
    if (line) {
      line.onmessage = null;
      line.close?.();
    }
    line = undefined;
  });
  globalThis.addEventListener('pageshow', () => {
    if (ears.size > 0 && line === undefined) channel();
  });
}
function channel() {
  wireLifecycle();
  if (line !== undefined) return line;
  try {
    line = new BroadcastChannel('nen');
    line.onmessage = ({ data }) => {
      if (typeof data !== 'object' || data === null) return;
      const msg = /** @type {{ topic?: unknown, body?: unknown }} */ (data);
      if (typeof msg.topic !== 'string') return;
      for (const f of ears.get(msg.topic) ?? []) {
        try {
          f(msg.body);
        } catch { /* lỗi ở một hàm nghe không chặn các hàm nghe khác */ }
      }
    };
  } catch { line = null; }
  return line;
}
/** @param {string} topic @param {(body: unknown) => void} f @returns {() => void} */
export function hear(topic, f) {
  channel();
  ears.set(topic, [...ears.get(topic) ?? [], f]);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const list = ears.get(topic);
    if (!list) return;
    const idx = list.indexOf(f);
    if (idx === -1) return;
    const next = [...list.slice(0, idx), ...list.slice(idx + 1)];
    if (next.length) ears.set(topic, next);
    else ears.delete(topic);
  };
}
/** @param {string} topic @param {unknown} [body] */
export function say(topic, body) {
  try {
    channel()?.postMessage({ topic, body });
  } catch { /* tab đang đóng */ }
}

/** Làm việc này, trừ khi một tab khác đang làm đúng việc đó. -> kết quả, hoặc undefined nếu nhường.
 * @template T @param {string} name @param {() => T | Promise<T>} work @returns {Promise<T | undefined>} */
export const alone = (name, work) => globalThis.navigator?.locks
  ? navigator.locks.request(name, { ifAvailable: true }, lock => lock ? work() : undefined)
  : Promise.resolve().then(work);

/** Làm việc này sau khi tab khác làm xong đúng việc đó, nhưng không chờ quá ms: tab giữ khoá có thể đã bị trình duyệt cho ngủ.
 * @template T @param {string} name @param {number} ms @param {() => T | Promise<T>} work @returns {Promise<T>} */
export async function after(name, ms, work) {
  if (!globalThis.navigator?.locks) return work();
  let begun = false;
  try {
    return await navigator.locks.request(name, { signal: AbortSignal.timeout(ms) }, () => {
      begun = true;
      return work();
    });
  } catch (e) {
    if (begun) throw e;
    return work();
  }
}
