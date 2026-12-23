// Trang đang hiện hay ẩn, vừa có mạng lại hay chưa. Gom ở đây để tầng dịch vụ không phải biết tới document.
export const hidden = () => document.hidden;
export function onWake(f) {
  document.addEventListener('visibilitychange', () => { if (!document.hidden) f(); });
  addEventListener('online', () => f());
}
