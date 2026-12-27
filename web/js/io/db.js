// Cơ sở dữ liệu trên máy người dùng (IndexedDB): giữ phần nến nối từ sàn (kho 'tail').
// Đổi cách lưu thì thêm một bước vào cuối STEPS, không sửa bước cũ: máy nào đang ở bước nào cũng đi tiếp được từ đó.
import { late } from './net.js';

/** @type {Array<(db: IDBDatabase) => void>} */
const STEPS = [
  // Giữ kho 'sample' trong bước v1 để tương thích ngược với cơ sở dữ liệu đã tạo ở các bản trước.
  db => {
    db.createObjectStore('tail');
    db.createObjectStore('sample', { keyPath: 'id' });
  },
];
/** @type {Promise<IDBDatabase> | null} */
let ready = null;
/** @returns {Promise<IDBDatabase>} */
function open() {
  return ready ??= late(new Promise((ok, no) => {
    const ask = indexedDB.open('nen', STEPS.length);
    ask.onupgradeneeded = e => {
      for (const step of STEPS.slice(e.oldVersion)) step(ask.result);
    };
    ask.onerror = () => no(ask.error);
    ask.onblocked = () => no(new Error('Cơ sở dữ liệu trên máy đang bận ở tab khác'));
    ask.onsuccess = () => {
      const db = ask.result;
      const drop = () => {
        db.close();
        ready = null;
      };
      db.onversionchange = drop; // tab khác đang chạy bản mới hơn và cần đổi cách lưu: nhường ngay
      db.onclose = () => { ready = null; };
      ok(db);
    };
  }), 4000).catch((/** @type {unknown} */ e) => {
    ready = null;
    throw e;
  });
}
/** @template T @param {string} box @param {IDBTransactionMode} mode @param {(store: IDBObjectStore) => IDBRequest<T>} work @param {boolean} [retry] @returns {Promise<T>} */
async function run(box, mode, work, retry = true) {
  const db = await open();
  /** @type {IDBTransaction} */
  let t;
  try {
    t = db.transaction(box, mode);
  } catch (e) {
    if (retry && typeof e === 'object' && e !== null && 'name' in e && /** @type {{ name?: unknown }} */ (e).name === 'InvalidStateError') {
      ready = null;
      return run(box, mode, work, false);
    }
    throw e;
  }
  return new Promise((ok, no) => {
    const ask = work(t.objectStore(box));
    const fail = () => no(t.error ?? ask.error ?? new Error('Giao dịch dữ liệu cục bộ bị huỷ'));
    t.oncomplete = () => ok(ask.result); // chỉ báo xong khi đã thật sự ghi xuống
    t.onabort = fail;
    t.onerror = fail;
  });
}
/** @param {string} box @param {IDBValidKey} key @returns {Promise<unknown>} */
export const get = (box, key) => run(box, 'readonly', s => s.get(key));
/** @param {string} box @param {unknown} value @param {IDBValidKey} [key] @returns {Promise<IDBValidKey>} */
export const put = (box, value, key) => run(box, 'readwrite', s => s.put(value, key));
/** Đóng kết nối IndexedDB hiện tại (nếu đang mở) để thao tác xoá cơ sở dữ liệu không bị onblocked. */
export async function close() {
  const active = ready;
  ready = null;
  if (!active) return;
  try {
    const db = await active;
    db.close();
  } catch { /* kết nối mở trước đó đã thất bại nên không còn handle để đóng */ }
}
