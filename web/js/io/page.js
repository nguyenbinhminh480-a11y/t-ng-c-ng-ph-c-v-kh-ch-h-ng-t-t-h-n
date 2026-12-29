// Trang đang hiện hay ẩn, vừa có mạng lại hay chưa, người dùng có đang tiết kiệm dữ liệu không. Gom ở đây để tầng dịch vụ không phải biết tới document.
export const hidden = () => document.hidden;
export const thrifty = () => !!navigator.connection?.saveData; // chỉ Chrome và các trình duyệt cùng họ cho biết
/** @param {() => void} f @param {AbortSignal} [signal] @returns {() => void} */
export function onWake(f, signal) {
  if (signal?.aborted) return () => {};
  const onVis = () => { if (!document.hidden) f(); };
  const onNet = () => f();
  const opts = signal ? { signal } : undefined;
  document.addEventListener?.('visibilitychange', onVis, opts);
  globalThis.addEventListener?.('online', onNet, opts);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    document.removeEventListener?.('visibilitychange', onVis);
    globalThis.removeEventListener?.('online', onNet);
  };
}
