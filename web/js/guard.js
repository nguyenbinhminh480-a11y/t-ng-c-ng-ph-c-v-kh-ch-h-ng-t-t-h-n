// Nạp trước mã chính. Nếu mã chính không tải được, hay hỏng ngay lúc đầu (ví dụ trình duyệt còn giữ vài tệp của bản cũ),
// thì nói ra thay vì để trang đứng im ở "Đang mở kho nến…". Mã chính gọi started() khi đã chạy được.
function broken(e) {
  if (e.target !== window && e.target.tagName !== 'SCRIPT') return; // phông chữ hay ảnh hỏng thì trang vẫn dùng được
  document.getElementById('status').textContent = 'Không mở được trang';
  const box = document.getElementById('error');
  box.textContent = 'Trang chưa nạp đủ, có thể do mạng yếu hoặc trang vừa có bản mới. Hãy tải lại trang.';
  const again = document.createElement('button');
  again.textContent = 'Tải lại trang'; again.onclick = () => location.reload(); box.append(' ', again); // trang đã cài ra màn hình chính thì không có nút tải lại của trình duyệt
  box.hidden = false;
  navigator.serviceWorker?.getRegistration().then(r => r?.unregister()); // lần tải lại tới lấy mọi thứ từ máy chủ, phòng khi bản giữ trên máy hỏng
}
window.started = () => removeEventListener('error', broken, true);
addEventListener('error', broken, true);
