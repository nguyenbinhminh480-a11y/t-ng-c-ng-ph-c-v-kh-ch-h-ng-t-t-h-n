// Vài thứ trình duyệt có mà Node không có, bản nhỏ nhất đủ cho bài kiểm: Cache Storage, IndexedDB, dung lượng, và các tab khác.
const late = f => setImmediate(f);
export const shelf = new Map(); // địa chỉ -> nội dung đã lưu trong Cache Storage
export const boxes = {}; // bảng -> Map(khoá -> giá trị) trong IndexedDB
export const disk = { quota: Infinity, persisted: 0, full: () => false }; // quota: số byte tối đa Cache Storage giữ được; full(địa chỉ): riêng tệp này thì báo hết chỗ
const used = () => [...shelf.values()].reduce((s, b) => s + b.length, 0);

globalThis.caches = { open: async () => ({
  match: async u => shelf.has(u) ? new Response(shelf.get(u)) : undefined,
  delete: async u => shelf.delete(u.url ?? u),
  put: async (u, res) => {
    const b = Buffer.from(await res.arrayBuffer());
    if (used() + b.length > disk.quota || disk.full(u)) throw new DOMException('Quota exceeded.', 'QuotaExceededError');
    shelf.set(u, b);
  },
  keys: async () => [...shelf.keys()].map(url => ({ url })),
}) };
Object.defineProperty(globalThis.navigator, 'storage', { value: {
  estimate: async () => ({ usage: used(), quota: disk.quota }), persist: async () => { disk.persisted++; return true; }, persisted: async () => disk.persisted > 0,
} });

globalThis.indexedDB = { version: 0, open(name, version) {
  const ask = { result: { createObjectStore: (box, { keyPath } = {}) => { boxes[box] = Object.assign(new Map(), { keyPath }); }, close() {}, transaction(box) {
    const t = {}, m = boxes[box], did = result => ({ result });
    late(() => t.oncomplete?.());
    return Object.assign(t, { objectStore: () => ({
      get: k => did(structuredClone(m.get(k))), getAll: () => did([...m.values()].map(v => structuredClone(v))), clear: () => did(m.clear()), delete: k => did(void m.delete(k)),
      put: (v, k) => did(void m.set(m.keyPath ? v[m.keyPath] : k, structuredClone(v))),
    }) });
  } } };
  late(() => { if (this.version < version) ask.onupgradeneeded({ oldVersion: this.version }); this.version = version; ask.onsuccess(); });
  return ask;
} };

// Các tab khác: other(topic, body) là một tab khác vừa nhắn.
const lines = [];
globalThis.BroadcastChannel = class { constructor() { lines.push(this); } postMessage(m) { structuredClone(m); } };
export const other = (topic, body) => { for (const l of lines) l.onmessage?.({ data: structuredClone({ topic, body }) }); };
