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
/** @typedef {{ job: Promise<IDBDatabase>, cancel: () => void }} DbHandle */
/** @type {DbHandle | null} */
let current = null;

/** @returns {DbHandle} */
function open() {
  if (current) return current;
  let abandoned = false;
  /** @type {IDBDatabase | null} */
  let opened = null;
  /** @type {((reason?: unknown) => void) | null} */
  let rejectPending = null;
  /** @type {DbHandle | null} */
  let entry = null;

  // Điểm dọn duy nhất cho phiên mở này: đánh dấu bỏ, gỡ current nếu còn sở hữu, huỷ promise chờ và đóng handle đang mở.
  const cancel = () => {
    abandoned = true;
    if (entry && current === entry) current = null;
    const reject = rejectPending;
    rejectPending = null;
    if (reject) reject(new Error('Kết nối cơ sở dữ liệu cục bộ đã bị đóng'));
    if (opened) {
      const db = opened;
      opened = null;
      db.close();
    }
  };

  /** @type {Promise<IDBDatabase>} */
  const raw = new Promise((ok, no) => {
    rejectPending = no;
    const ask = indexedDB.open('nen', STEPS.length);
    ask.onupgradeneeded = e => {
      if (abandoned) {
        ask.transaction?.abort();
        return;
      }
      for (const step of STEPS.slice(e.oldVersion)) step(ask.result);
    };
    ask.onerror = () => {
      abandoned = true;
      rejectPending = null;
      no(ask.error ?? new Error('Không mở được cơ sở dữ liệu cục bộ'));
    };
    ask.onblocked = () => {
      abandoned = true;
      rejectPending = null;
      no(new Error('Cơ sở dữ liệu trên máy đang bận ở tab khác'));
    };
    ask.onsuccess = () => {
      rejectPending = null;
      const db = ask.result;
      if (abandoned || current !== entry) {
        db.close();
        return;
      }
      opened = db;
      db.onversionchange = cancel; // tab khác đang chạy bản mới hơn và cần đổi cách lưu: nhường ngay
      db.onclose = () => {
        opened = null;
        if (entry && current === entry) current = null;
      };
      ok(db);
    };
  });

  const job = late(raw, 4000).catch((/** @type {unknown} */ e) => {
    cancel();
    throw e;
  });

  entry = { job, cancel };
  current = entry;
  return entry;
}

/** @template T @param {string} box @param {IDBTransactionMode} mode @param {(store: IDBObjectStore) => IDBRequest<T>} work @param {boolean} [retry] @returns {Promise<T>} */
async function run(box, mode, work, retry = true) {
  const handle = open();
  const db = await handle.job;
  /** @type {IDBTransaction} */
  let t;
  try {
    t = db.transaction(box, mode);
  } catch (e) {
    if (retry && typeof e === 'object' && e !== null && 'name' in e && /** @type {{ name?: unknown }} */ (e).name === 'InvalidStateError') {
      handle.cancel();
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
/** Đóng kết nối IndexedDB hiện tại (hoặc huỷ lượt mở đang chờ) để thao tác xoá cơ sở dữ liệu không bị onblocked. */
export async function close() {
  const active = current;
  if (!active) return;
  active.cancel();
  try {
    await active.job;
  } catch { /* kết nối mở trước đó đã thất bại hoặc vừa bị huỷ */ }
}
