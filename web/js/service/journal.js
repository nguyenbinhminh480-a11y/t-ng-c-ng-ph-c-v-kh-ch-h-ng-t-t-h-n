// Sổ ghi của trang: lỗi và những việc lớn vừa làm, kèm từng chặng mất bao lâu. Chỉ nằm trong bộ nhớ của tab này, không gửi đi đâu;
// phục vụ chẩn đoán trong phiên chạy, thẻ Performance của trình duyệt và kiểm thử tự động (xem docs/bao-mat.md mục A09).
const MOST = 40;
/** @type {JournalEntry[]} */
const lines = []; // dòng mới nhất đứng đầu
export const notes = () => lines;
export const clear = () => { lines.length = 0; };

/** Dòng giống hệt dòng vừa ghi thì chỉ đếm thêm: một lỗi lặp lại mỗi nhịp không được đẩy hết những dòng khác ra ngoài.
 * @param {string} text @param {Partial<Omit<JournalEntry, 'at' | 'text' | 'times'>>} [more] */
export function note(text, more) {
  const [top] = lines;
  if (top?.text === text && !more?.laps) {
    top.times++;
    top.at = Date.now();
    return;
  }
  lines.unshift({ at: Date.now(), text, times: 1, ...more });
  lines.length = Math.min(lines.length, MOST);
}
/** where: đang làm gì thì lỗi. Trình duyệt ném được cả những thứ không phải Error.
 * @param {unknown} e @param {string} where */
export function oops(e, where) {
  const err = typeof e === 'object' && e !== null
    ? /** @type {{ name?: unknown, message?: unknown, stack?: unknown }} */ (e)
    : null;
  if (err?.name === 'AbortError') return; // người dùng bấm dừng
  let what;
  try {
    what = typeof err?.message === 'string' && err.message
      ? `${String(err.name ?? 'Error')}: ${err.message}`
      : String(e);
  } catch {
    what = 'không rõ';
  }
  const [, at] = String(err?.stack ?? '').match(/([\w-]+\.m?js[^\s)]*:\d+:\d+)/) ?? [];
  note(`Lỗi ở ${where}: ${what}${at ? ` (${at})` : ''}`, { bad: true });
}

/** Bấm giờ một việc đi qua nhiều tầng. lap(chặng): chặng vừa xong, tính từ chặng trước; done(câu, thêm): ghi vào sổ.
 * Chặng nào cũng hiện trong thẻ Performance của trình duyệt, đặt cạnh mọi thứ khác đang chạy lúc đó.
 * @param {string} name @returns {StopwatchLike} */
export function stopwatch(name) {
  const t0 = performance.now();
  /** @type {Array<[string, number]>} */
  const laps = [];
  let last = t0;
  return {
    lap(part) {
      const t = performance.now();
      const label = `${name}: ${part}`;
      laps.push([part, t - last]);
      performance.measure(label, { start: last, end: t });
      performance.clearMeasures(label); // đã vào thẻ Performance rồi, đừng để tích lại trong trang
      last = t;
    },
    done(text, more) { note(text, { laps, ms: last - t0, more }); },
  };
}
