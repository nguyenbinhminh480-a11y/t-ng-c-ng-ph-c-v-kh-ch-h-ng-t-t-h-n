// Cơ sở dữ liệu trên máy người dùng (IndexedDB): phần nến nối từ sàn, và mẫu đã lưu.
// Đổi cách lưu thì thêm một bước vào cuối STEPS, không sửa bước cũ: máy nào đang ở bước nào cũng đi tiếp được từ đó.
import { late } from './net.js';

const STEPS = [
  db => { db.createObjectStore('tail'); db.createObjectStore('sample', { keyPath: 'id' }); },
];
let ready = null;
function open() {
  return ready ??= late(new Promise((ok, no) => {
    const ask = indexedDB.open('nen', STEPS.length);
    ask.onupgradeneeded = e => { for (const step of STEPS.slice(e.oldVersion)) step(ask.result); };
    ask.onerror = () => no(ask.error);
    ask.onsuccess = () => {
      const db = ask.result, drop = () => { db.close(); ready = null; };
      db.onversionchange = drop; // tab khác đang chạy bản mới hơn và cần đổi cách lưu: nhường ngay
      db.onclose = () => { ready = null; };
      ok(db);
    };
  }), 4000).catch(e => { ready = null; throw e; });
}
async function run(box, mode, work) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(box, mode), ask = work(t.objectStore(box));
    t.oncomplete = () => ok(ask.result); // chỉ báo xong khi đã thật sự ghi xuống
    t.onabort = () => no(t.error ?? ask.error);
  });
}
export const get = (box, key) => run(box, 'readonly', s => s.get(key));
export const all = box => run(box, 'readonly', s => s.getAll());
export const put = (box, value, key) => run(box, 'readwrite', s => s.put(value, key));
export const puts = (box, values) => run(box, 'readwrite', s => values.map(v => s.put(v)).at(-1)); // hoặc ghi được hết, hoặc không ghi gì
export const del = (box, key) => run(box, 'readwrite', s => s.delete(key));
export const clear = box => run(box, 'readwrite', s => s.clear());
