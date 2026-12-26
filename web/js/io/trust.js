// Mã nào được chạy ngoài trang, và chạy theo luật nào. Trang đã đóng dấu lúc đăng (tools/stamp.mjs) thì trình duyệt chỉ nhận địa chỉ mã
// được duyệt ở đây, và từ chối mọi chỗ ghép chuỗi thành HTML. Xem docs/bao-mat.md.
const HOME = new URL('./', globalThis.document?.baseURI ?? new URL('../../', import.meta.url)), OURS = ['js/worker.js', 'sw.js'], sealed = !!globalThis.document?.documentElement.dataset['version'];

/** Ảnh được đọc trong worker, mà worker mở thẳng từ tệp thì chỉ theo chính sách kết nối gửi kèm tệp đó, và GitHub Pages không cho gửi kèm.
 * Trang mở từ bản giữ trên máy thì sw.js gửi kèm giúp. Còn không thì mở qua một mẩu mã do chính trang tạo ra (địa chỉ blob:): kiểu đó
 * theo luôn chính sách của trang. Đường nào thì trong worker cũng không gửi được gì đi đâu.
 * @param {string} url */
const wrap = url => URL.createObjectURL(new Blob([`import ${JSON.stringify(url)};`], { type: 'text/javascript' }));
/** @param {string} name */
function pass(name) {
  if (!OURS.includes(name)) throw new TypeError(`Trang không chạy mã từ ${name}`);
  const { href } = new URL(name, HOME);
  return sealed && name !== 'sw.js' && !navigator.serviceWorker?.controller ? wrap(href) : href;
}
/** @type {TrustedTypePolicy | undefined} */
let policy;
try { policy = globalThis.trustedTypes?.createPolicy('soi-nen', { createScriptURL: pass }); } catch { /* trang bọc bên ngoài không cho đặt chính sách */ }
/** @param {string} name @returns {string | TrustedScriptURL} */
export const script = name => policy ? policy.createScriptURL(name) : pass(name);
