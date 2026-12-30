// Trang đang hiện hay ẩn, vừa có mạng lại hay chưa, người dùng có đang tiết kiệm dữ liệu không. Gom ở đây để tầng dịch vụ không phải biết tới document.
export const hidden = () => document.hidden;
export const thrifty = () => !!navigator.connection?.saveData; // chỉ Chrome và các trình duyệt cùng họ cho biết
/** @param {() => void} f @param {AbortSignal} [signal] @returns {() => void} */
export function onWake(f, signal) {
  if (signal?.aborted) return () => {};
  /** @type {readonly [EventTarget | undefined, string, (e: Event) => void][]} */
  const list = [[document, 'visibilitychange', () => { if (!document.hidden) f(); }], [document, 'resume', f], [globalThis, 'online', f], [globalThis, 'pageshow', e => { if ('persisted' in e && e.persisted) f(); }]];
  const opts = signal ? { signal } : undefined;
  for (const [t, k, h] of list) t?.addEventListener?.(k, h, opts);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    for (const [t, k, h] of list) t?.removeEventListener?.(k, h);
  };
}
