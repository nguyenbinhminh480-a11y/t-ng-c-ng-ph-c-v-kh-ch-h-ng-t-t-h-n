// Các tab khác đang mở cùng trang này: nhắn nhau (BroadcastChannel) và giành việc để không ai làm trùng (Web Locks).
// Trình duyệt thiếu cái nào thì mỗi tab tự lo, như thể chỉ có một mình.
const ears = new Map();
let line;
function channel() {
  if (line !== undefined) return line;
  try {
    line = new BroadcastChannel('nen');
    line.onmessage = ({ data }) => { for (const f of ears.get(data?.topic) ?? []) f(data.body); };
  } catch { line = null; }
  return line;
}
export function hear(topic, f) { channel(); ears.set(topic, [...ears.get(topic) ?? [], f]); }
export function say(topic, body) { try { channel()?.postMessage({ topic, body }); } catch { /* tab đang đóng */ } }

// Làm việc này, trừ khi một tab khác đang làm đúng việc đó. -> kết quả, hoặc undefined nếu nhường.
export const alone = (name, work) => globalThis.navigator?.locks ? navigator.locks.request(name, { ifAvailable: true }, lock => lock ? work() : undefined) : work();

// Làm việc này sau khi tab khác làm xong đúng việc đó, nhưng không chờ quá ms: tab giữ khoá có thể đã bị trình duyệt cho ngủ.
export async function after(name, ms, work) {
  if (!globalThis.navigator?.locks) return work();
  let begun = false;
  try { return await navigator.locks.request(name, { signal: AbortSignal.timeout(ms) }, () => { begun = true; return work(); }); } catch (e) {
    if (begun) throw e;
    return work();
  }
}
