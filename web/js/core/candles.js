// Mô hình nến OHLC (số nguyên 10^-digits USD), TailBuffer và mã lỗi miền dùng chung.

export const MOST = 2 ** 30 - 1;
export const MAX_GAP = 10_000;

export const OHLC = Object.freeze({ OPEN: 0, HIGH: 1, LOW: 2, CLOSE: 3, STRIDE: 4 });
const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;

export const ErrorCode = Object.freeze({
  STALE: 'stale',
  BROKEN: 'broken',
  OLD: 'old',
  ODD: 'odd',
  HUNG: 'hung',
});

/** @param {unknown} err @returns {string | undefined} */
export function errorCode(err) {
  if (typeof err !== 'object' || err === null || !('code' in err)) return undefined;
  const code = /** @type {{ code?: unknown }} */ (err).code;
  return typeof code === 'string' ? code : undefined;
}

/** @param {unknown} err @param {string} code */
export const isErrorCode = (err, code) => errorCode(err) === code;

/** Lỗi có thông điệp viết sẵn cho người dùng đọc (thay thế cách đoán bằng regex tiếng Việt). */
export class UserError extends Error {
  /** @type {boolean} */
  userFacing = true;
  /** @type {string | undefined} */
  code;
  /** @type {number | undefined} */
  status;

  /** @param {string} message @param {{ code?: string | undefined, status?: number | undefined, cause?: unknown }} [opts] */
  constructor(message, opts) {
    super(message, opts && 'cause' in opts ? { cause: opts.cause } : undefined);
    this.name = 'UserError';
    if (opts?.code !== undefined) this.code = opts.code;
    if (opts?.status !== undefined) this.status = opts.status;
  }
}

/** @param {unknown} err @returns {err is Error & { userFacing: true }} */
export function isUserFacing(err) {
  return err instanceof Error && /** @type {CodedError} */ (err).userFacing === true && err.message.length > 0;
}

/** @param {string} message @param {string} code @param {unknown} [cause] @returns {CodedError} */
export function codedError(message, code, cause) {
  const err = cause === undefined ? new Error(message) : new Error(message, { cause });
  return Object.assign(err, { code, userFacing: true });
}

/** Bốn giá hợp lệ thành một cây nến (viết xuôi để loại cả NaN).
 * @param {number} o @param {number} h @param {number} l @param {number} c */
export const sane = (o, h, l, c) => l > 0 && h <= MOST && h >= o && h >= c && l <= o && l <= c;

/** @param {number} o @param {number} h @param {number} l @param {number} c @param {number} prev */
export const isFlatCandle = (o, h, l, c, prev) => o === h && h === l && l === c && (!(prev > 0) || o === prev);

/** Kiểm biên lát cắt [base, base + len) đúng một lần trước vòng lặp nóng (fail-closed thay cho ?? 0 che lỗi vượt biên).
 * @param {ArrayLike<number>} arr @param {number} base @param {number} len */
export function assertSlice(arr, base, len) {
  if (!Number.isInteger(base) || !Number.isInteger(len) || base < 0 || len < 0 || base + len > arr.length) {
    throw new RangeError(`Lát cắt [${base}, ${base + len}) vượt kích thước mảng ${arr.length}`);
  }
}

/** @param {CandleBlock} block @param {CandleTail} tail @returns {CandleBlock} */
export function join(block, tail) {
  const n = block.n + tail.idle.length;
  const px = new Int32Array(STRIDE * n);
  const idle = new Uint8Array(n);
  px.set(block.px);
  px.set(tail.px, STRIDE * block.n);
  idle.set(block.idle);
  idle.set(tail.idle, block.n);
  return { n, px, idle };
}

/** Mô hình phần nến nối sau kho tĩnh: kiểm định bản lưu, dịch bản và hoàn nguyên an toàn. */
export class TailBuffer {
  /** @type {number[]} */ px = [];
  /** @type {number[]} */ idle = [];
  /** @type {KlineRow | null} */ form = null;
  /** @type {Promise<void> | null} */ job = null;
  /** @type {Promise<void> | null} */ past = null;
  kept = 0;
  asked = -Infinity; // giờ sàn của lần hỏi gần nhất, nếu câu trả lời có cả nến mở sau nến đóng cuối cùng

  get closedCount() { return this.idle.length; }
  get totalCount() { return this.idle.length + (this.form ? 1 : 0); }

  /** @param {number} delta */
  adoptShift(delta) {
    if (!delta) return;
    const drop = delta < 0 ? Infinity : delta;
    this.px.splice(0, STRIDE * drop);
    this.idle.splice(0, drop);
    this.kept = 0;
  }

  /** @param {number} close */
  appendFlat(close) {
    this.px.push(close, close, close, close);
    this.idle.push(1);
  }

  /** @param {number} index @param {OhlcTuple} ohlc @param {number} idleFlag */
  setClosed(index, ohlc, idleFlag) {
    const base = STRIDE * index;
    if (index < this.kept && (this.idle[index] !== idleFlag || ohlc.some((v, k) => v !== this.px[base + k]))) this.kept = index; // sàn sửa nến đã cất: phải cất lại
    this.px[base + OPEN] = ohlc[OPEN];
    this.px[base + HIGH] = ohlc[HIGH];
    this.px[base + LOW] = ohlc[LOW];
    this.px[base + CLOSE] = ohlc[CLOSE];
    this.idle[index] = idleFlag;
  }

  /** @returns {TailSnapshot} */
  snapshot() {
    return { px: this.px.slice(), idle: this.idle.slice(), form: this.form };
  }

  /** @param {TailSnapshot} snap @param {number} shift */
  restore(snap, shift) {
    this.px = shift >= 0 ? snap.px.slice(STRIDE * shift) : [];
    this.idle = shift >= 0 ? snap.idle.slice(shift) : [];
    this.form = snap.form;
    if (shift !== 0) this.kept = 0;
  }

  /** @param {unknown} raw @param {number} digits @param {number} fixedClose @param {(t: number) => number | null} resolveSkip */
  loadPersisted(raw, digits, fixedClose, resolveSkip) {
    if (typeof raw !== 'object' || raw === null || this.idle.length) return false;
    const r = /** @type {{ t?: unknown, digits?: unknown, px?: unknown, idle?: unknown }} */ (raw);
    if (
      typeof r.t !== 'number'
      || !Number.isSafeInteger(r.t)
      || r.digits !== digits
      || !(r.px instanceof Int32Array)
      || !(r.idle instanceof Uint8Array)
    ) return false;
    const skip = resolveSkip(r.t);
    if (skip === null || skip < 0) return false;
    const { px, idle } = r;
    const n = idle.length;
    if (px.length !== STRIDE * n) return false;
    for (let i = 0, prev = skip === 0 ? fixedClose : -1; i < n; i++) {
      const b = STRIDE * i;
      const o = px[b + OPEN] ?? 0;
      const h = px[b + HIGH] ?? 0;
      const l = px[b + LOW] ?? 0;
      const c = px[b + CLOSE] ?? 0;
      const id = idle[i] ?? 0;
      if (!sane(o, h, l, c) || id > 1) return false;
      if (id && !isFlatCandle(o, h, l, c, prev)) return false;
      prev = i + 1 === skip ? fixedClose : c;
    }
    this.px = [...px.subarray(STRIDE * skip)];
    this.idle = [...idle.subarray(skip)];
    this.kept = this.idle.length;
    return true;
  }

  /** @returns {CandleTail | undefined} */
  toCandleTail() {
    if (!this.totalCount) return undefined;
    const { form, px, idle } = this;
    return {
      px: Int32Array.from(form ? [...px, ...form.px] : px),
      idle: Uint8Array.from(form ? [...idle, form.idle] : idle),
      form: !!form,
    };
  }
}
