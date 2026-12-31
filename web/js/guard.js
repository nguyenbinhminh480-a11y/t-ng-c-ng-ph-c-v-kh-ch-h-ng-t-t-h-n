// Nạp trước mã chính, làm hai việc.
// 1. Xin sớm những tệp sắp cần: mã (danh sách ở cuối index.html), và danh mục kho nến. Danh mục phải hỏi lại máy chủ nên không dùng
//    <link rel=preload> được: kiểu đó lấy cả bản trình duyệt đang nhớ tạm, có thể đã cũ. io/net.js dùng câu trả lời này cho lần xin đầu tiên.
for (const f of document.currentScript?.dataset.next?.split(' ') ?? []) if (f) { const a = document.createElement('link'); a.rel = 'modulepreload'; a.href = `js/${f}.js`; document.head.append(a); }
const menu = new URL('data/manifest.json', document.baseURI).href;
window.early = { [menu]: fetch(menu, { cache: 'no-cache', priority: 'low', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(20000) }).catch(() => null) };
/** 2. Nếu mã chính không tải được, hay hỏng ngay lúc đầu (ví dụ trình duyệt còn giữ vài tệp của bản cũ), thì nói ra thay vì để trang
 *    đứng im ở "Đang mở dữ liệu nến…". Mã chính gọi started() khi đã chạy được.
 * @param {Event} e */
let shown = false;
/** @param {Event} e */
function broken(e) {
  if (shown) return;
  const target = e.target;
  if (e.type === 'error' && target !== window && !(target instanceof Element && target.tagName === 'SCRIPT')) return; // phông chữ hay ảnh hỏng thì trang vẫn dùng được
  shown = true;
  const st = document.getElementById('status');
  if (st) st.textContent = 'Không mở được trang';
  const gate = document.getElementById('auth-gate');
  const box = gate && !gate.hidden ? document.getElementById('auth-err') : document.getElementById('error');
  if (!box) return;
  box.textContent = 'Trang chưa nạp đủ, có thể do mạng yếu hoặc trang vừa có bản mới. Hãy tải lại trang.';
  // Bỏ bản giữ trên máy, để lần tải lại tới lấy mọi thứ từ máy chủ. Phải bỏ xong rồi mới tải lại, không thì lại nhận đúng bản đang hỏng.
  const gone = Promise.race([navigator.serviceWorker?.getRegistration().then(r => r?.unregister()).catch(() => undefined), new Promise(ok => { setTimeout(ok, 3000); })]);
  const again = document.createElement('button');
  again.type = 'button'; again.textContent = 'Tải lại trang'; again.onclick = () => void gone.then(() => location.reload()); box.append(' ', again); // trang đã cài ra màn hình chính thì không có nút tải lại của trình duyệt
  box.hidden = false;
}
window.started = () => {
  removeEventListener('error', broken, true);
  removeEventListener('unhandledrejection', broken);
};
addEventListener('error', broken, true);
addEventListener('unhandledrejection', broken);
