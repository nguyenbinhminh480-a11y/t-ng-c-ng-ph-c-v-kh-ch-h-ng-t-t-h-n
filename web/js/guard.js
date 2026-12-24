// Nạp trước mã chính. Nếu mã chính không tải được, hay hỏng ngay lúc đầu (ví dụ trình duyệt còn giữ vài tệp của bản cũ),
// thì nói ra thay vì để trang đứng im ở "Đang mở kho nến…". Mã chính gọi started() khi đã chạy được.
function broken(e) {
  if (e.target !== window && e.target.tagName !== 'SCRIPT') return; // phông chữ hay ảnh hỏng thì trang vẫn dùng được
  const st = document.getElementById('status');
  if (st) st.textContent = 'Không mở được trang';
  const box = document.getElementById('error');
  if (!box) return;
  box.textContent = 'Trang chưa nạp đủ, có thể do mạng yếu hoặc trang vừa có bản mới. Hãy tải lại trang.';
  box.hidden = false;
}
window.started = () => removeEventListener('error', broken, true);
addEventListener('error', broken, true);
