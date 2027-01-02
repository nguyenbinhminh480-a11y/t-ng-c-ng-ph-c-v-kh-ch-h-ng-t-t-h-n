// Nến thật cho con AI: theo một dãy nến của Binance, giữ đủ 960 nến có màu kèm khối lượng và chấm lại bộ 100 bài mỗi khi có nến mới đóng.
// Dùng Feed riêng chứ không chung với màn Trực tiếp: kho của trang không giữ khối lượng, nên lượt đầu phải hỏi trọn một trang từ sàn.
import { Feeds } from './live.js';
import { PAGE, klines } from '../io/binance.js';
import { BIT_FRAMES, BIT_SPAN, weighBits } from '../core/bits.js';
import { OHLC } from '../core/candles.js';
import { DISPOSE } from '../core/scope.js';

const { OPEN, CLOSE } = OHLC;
const KEEP = PAGE - 1; // một trang: 999 nến đã đóng và nến đang chạy
const MOST = 3 * PAGE; // mở trang nhiều ngày thì chỉ giữ chừng này nến
const SLICE = 8; // tính liền nhiều nhất chừng này mili giây rồi nhường chỗ, để trang không khựng

/** @typedef {{ asset: string, tf: string, feed: LiveFeedLike, rows: KlineRow[], deep: boolean, key: string, next: number, have: number, bits: BitVerdict | null, picks: Map<number, number>, tally: BitTally }} Line */

/** @param {KlineRow} r */
const coloured = r => r.px[OPEN] !== r.px[CLOSE];
/** @returns {Promise<void>} */
const breathe = () => globalThis.scheduler?.yield?.() ?? new Promise(ok => { setTimeout(ok, 0); });

/** Nối nến Feed vừa lấy vào dãy đang giữ. Máy ngủ lâu thì Feed lấy lại từ đầu, dãy cũ không còn liền nữa nên bỏ.
 * @param {StoreLike} store @param {string} tf @param {KlineRow[]} kept @param {readonly KlineRow[]} fresh */
function join(store, tf, kept, fresh) {
  const [first] = fresh;
  if (!first) return kept;
  const old = kept.filter(r => r.t < first.t), last = old.at(-1);
  return (last && store.slot(tf, last.t) + 1 === store.slot(tf, first.t) ? [...old, ...fresh] : [...fresh]).slice(-MOST);
}

/** Chấm lại những lần đã chọn bằng nến đã đóng: sàn có sửa nến thì số này cũng đúng theo. Nến đứng giá không đúng cũng không sai.
 * @param {ReadonlyMap<number, number>} picks @param {readonly KlineRow[]} rows @returns {BitTally} */
function score(picks, rows) {
  let right = 0, total = 0;
  for (const r of rows) {
    const bit = picks.get(r.t);
    if (bit === undefined || !coloured(r)) continue;
    total++;
    if (bit === (r.px[CLOSE] > r.px[OPEN] ? 1 : 0)) right++;
  }
  return { right, total };
}

export class AiLive {
  /** @type {Feeds} */ #feeds;
  /** @type {Map<string, Line>} */ #lines = new Map();
  /** @type {Line | null} */ #line = null;
  /** @type {Promise<void> | null} */ #job = null;

  /** @param {Record<string, StoreLike>} stores */
  constructor(stores) { this.#feeds = new Feeds(stores); }

  /** Dãy để Live hỏi sàn; null là không theo đồng nào. @returns {LiveFeedLike | null} */
  get feed() { return this.#line?.feed ?? null; }

  /** @param {string} asset @param {string} tf */
  follow(asset, tf) {
    const k = `${asset}/${tf}`;
    let line = this.#lines.get(k);
    if (!line) {
      const feed = this.#feeds.of(asset, tf);
      if (BIT_FRAMES.includes(tf)) feed.keep = KEEP;
      line = { asset, tf, feed, rows: [], deep: false, key: '', next: 0, have: 0, bits: null, picks: new Map(), tally: { right: 0, total: 0 } };
      this.#lines.set(k, line);
    }
    if (line !== this.#line) this.#job = null; // việc của đồng cũ tự bỏ dở
    this.#line = line;
  }

  stop() { this.#line = null; this.#job = null; }

  destroy() {
    this.stop();
    this.#lines.clear();
    this.#feeds.destroy();
  }

  [DISPOSE]() { this.destroy(); }

  /** Gọi sau mỗi nhịp hỏi sàn. Lượt trước chưa xong thì chờ cùng lượt đó. */
  beat() {
    const line = this.#line;
    if (!line) return Promise.resolve();
    if (this.#job) return this.#job;
    const job = this.#run(line).finally(() => { if (this.#job === job) this.#job = null; });
    this.#job = job;
    return job;
  }

  /** @param {Line} line */
  async #run(line) {
    const { asset, tf, feed } = line, { store } = feed;
    line.rows = join(store, tf, line.rows, feed.rows);
    line.have = line.rows.filter(coloured).length;
    const [first] = line.rows;
    if (!first || feed.dated !== null || !BIT_FRAMES.includes(tf)) return;
    if (!line.deep && line.have < BIT_SPAN) { // sáu năm nến của năm đồng: hai trang luôn đủ 960 nến có màu
      const older = store.read(tf, await klines(asset, tf, `endTime=${first.t - 1}&limit=${PAGE}`));
      const head = line.rows[0]?.t ?? Infinity;
      line.rows = [...older.filter(r => r.closed && r.t < head), ...line.rows];
      line.deep = true;
      line.have = line.rows.filter(coloured).length;
    }
    const last = line.rows.at(-1);
    if (!last || this.#line !== line) return;
    const key = `${last.t}/${last.px}/${last.vol}/${line.deep}`;
    if (key === line.key) return;
    const next = store.timeOf(tf, store.slot(tf, last.t) + 1), bits = line.have < BIT_SPAN ? null : await this.#weigh(line, next);
    if (this.#line !== line) return;
    if (bits?.choice) line.picks.set(next, bits.choice.bit);
    Object.assign(line, { key, next, bits, tally: score(line.picks, line.rows) });
  }

  /** @param {Line} line @param {number} next */
  async #weigh(line, next) {
    const steps = weighBits(line.rows, next);
    for (let until = performance.now() + SLICE; this.#line === line;) {
      const { done, value } = steps.next();
      if (done) return value;
      if (performance.now() < until) continue;
      await breathe();
      until = performance.now() + SLICE;
    }
    return null;
  }

  /** Những gì con AI cần để trả lời. Giá đã cũ thì không đưa ra lựa chọn. @returns {AiLiveView | null} */
  look() {
    if (!this.#line) return null;
    const { asset, tf, feed, rows, next, have, bits, tally } = this.#line, { store, form, dated, left } = feed;
    return { asset, tf, digits: store.digits, rows, form, next, old: dated, left, have, bits: dated === null ? bits : null, tally };
  }
}
