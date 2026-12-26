// Trang đang hiện hay ẩn, vừa có mạng lại hay chưa, người dùng có đang tiết kiệm dữ liệu không. Gom ở đây để tầng dịch vụ không phải biết tới document.
export const hidden = () => document.hidden;
export const thrifty = () => !!navigator.connection?.saveData; // chỉ Chrome và các trình duyệt cùng họ cho biết
/** @param {() => void} f */
export function onWake(f) {
  document.addEventListener('visibilitychange', () => { if (!document.hidden) f(); });
  addEventListener('online', () => f());
}
