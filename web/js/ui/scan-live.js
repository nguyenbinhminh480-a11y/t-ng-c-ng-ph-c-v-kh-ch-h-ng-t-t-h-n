// Nối nến thật vào khung chat AI: hiểu câu hỏi cần dãy nến nào, chờ nến, trả lời, rồi viết lại câu trả lời khi có nến mới đóng.
// Phần lấy nến và chấm 100 bài (service/ai-live.js) nặng gần bằng cả khung chat, nên tới lúc có người hỏi nến thật mới tải.
// @scar SCAR-AILIVE-01 | Đau: thẻ trả lời ETH mà hiện số của BTC | Bẫy: đổi dãy nến sau một await
// @reflex Đổi dãy ngay trong ask(), mọi việc chờ để sau | Canh: tests/scan-live-ui.test.js
import { BIT_FRAMES } from '../core/bits/span.js';
import { OHLC, isUserFacing } from '../core/candles.js';
import { readMarket } from '../core/scan-live.js';
import { DISPOSE } from '../core/scope.js';
import { oops } from '../service/journal.js';
import { TFS, TF_NAME, countdown, pct, price, since } from './format.js';

const { OPEN, HIGH, LOW, CLOSE } = OHLC;
const SHOWN = 100; // số nến đã đóng đưa vào phần đọc cấu trúc, râu, mẫu hình
const PATIENCE = 10; // chờ quá chừng này giây thì nói cho người hỏi biết là vẫn đang chờ
const HOME = { assets: ['BTC', 'ETH', 'BNB', 'SOL', 'LINK'], tf: '5m' }; // dùng để hiểu câu hỏi khi kho nến chưa mở

/** @param {string} asset @param {string} tf */
const nameOf = (asset, tf) => `${asset} ${TF_NAME[tf] ?? tf}`;
/** Khung ngoài 5 và 15 phút không chấm bài nào, nên có nến là đủ. @param {AiLiveView} v */
const ready = v => v.rows.length > 0 && (v.next > 0 || v.old !== null || !BIT_FRAMES.includes(v.tf));

export class ScanLive {
  #opts;
  #load;
  /** @type {import('../service/ai-live.js').AiLive | null} */ #ai = null;
  /** @type {Record<string, StoreLike> | null} */ #stores = null;
  /** @type {{ asset: string, tf: string } | null} */ #line = null; // dãy đang theo, có ngay từ lúc hỏi
  /** @type {string[]} */ #asked = []; // những câu hỏi đang chờ nến, trả lời lần lượt
  #waited = 0;
  #note = ''; // dòng chờ dưới câu hỏi
  #shown = ''; // thẻ trên màn hình đang viết theo nến nào

  /** @param {ScanLiveOpts & { chat: import('./scan-chat.js').ScanChat, load?: () => Promise<typeof import('../service/ai-live.js')> }} opts */
  constructor({ load = () => import('../service/ai-live.js'), ...opts }) { this.#opts = opts; this.#load = load; }

  /** Đang theo nến thật, kể cả khi phần chấm còn đang tải. */
  get on() { return this.#line !== null; }
  /** Dãy nến cần hỏi sàn; null là không có gì để hỏi. */
  get feed() { return this.#ai?.feed ?? null; }

  /** @param {string} text @returns {boolean} đã nhận câu hỏi này, khung chat không cần trả lời nữa */
  ask(text) {
    const { chat, stores, asset, hasPhoto, onPhoto } = this.#opts, all = stores(), line = this.#line;
    const assets = all ? Object.keys(all) : HOME.assets;
    const want = readMarket(text, { assets, frames: TFS, asset: line?.asset ?? asset() ?? assets[0] ?? '', tf: line?.tf ?? HOME.tf, live: this.on, photo: hasPhoto() });
    if (want && 'photo' in want) { this.stop(); onPhoto(); return false; }
    if (want && 'missing' in want) { chat.say(`Kho chỉ có nến ${assets.join(', ')}, chưa có ${want.missing}.`); return true; }
    const next = want ?? line;
    if (!next) return false;
    if (!all) { chat.say('Kho nến chưa mở xong, hỏi lại sau ít giây.'); return true; }
    if (this.#stores !== all) this.#drop();
    const same = line?.asset === next.asset && line.tf === next.tf, view = this.#ai?.look();
    if (same && view && !this.#asked.length && ready(view)) { this.#answer([text], view); return true; }
    this.#asked = same ? [...this.#asked, text] : [text];
    this.#waited = 0;
    this.#line = { asset: next.asset, tf: next.tf };
    this.#wait(`Đang lấy nến ${nameOf(next.asset, next.tf)} từ Binance…`);
    if (!this.#ai) void this.#open();
    else if (!same) this.#follow(this.#ai);
    return true;
  }

  /** Đổi dãy ngay lúc hỏi: không có lúc nào nến của đồng cũ đứng cạnh câu hỏi về đồng mới. @param {import('../service/ai-live.js').AiLive} ai */
  #follow(ai) {
    if (!this.#line) return;
    ai.follow(this.#line.asset, this.#line.tf);
    this.#opts.onFollow();
  }

  async #open() {
    try {
      const { AiLive } = await this.#load(), all = this.#opts.stores();
      if (!this.on || !all) return; // trong lúc tải thì đã thôi hỏi
      this.#ai ??= new AiLive(all); // hỏi dồn lúc đang tải thì vẫn chỉ một bản
      this.#stores = all;
      this.#follow(this.#ai);
    } catch (e) {
      oops(e, 'tải phần chấm nến');
      if (!this.on) return;
      this.stop();
      this.#opts.chat.say('Chưa tải được phần chấm nến. Xem lại mạng rồi hỏi lại; vẫn không được thì tải lại trang.');
    }
  }

  /** Gọi sau mỗi lượt hỏi sàn. @param {boolean | null} ok hỏi được hay không */
  async beat(ok) {
    const ai = this.#ai, feed = ai?.feed;
    if (!ai || !feed) return;
    /** @type {unknown} */ let err = null;
    try { await ai.beat(); } catch (e) { err = e; }
    const view = this.#ai === ai && ai.feed === feed ? ai.look() : null;
    if (!view) return;
    if (!ready(view)) {
      if (this.#asked.length && (ok === false || err)) this.#wait(isUserFacing(err) && err instanceof Error ? `${err.message}, đang thử lại…` : 'Chưa nối được với Binance, đang thử lại…');
    } else if (this.#asked.length) this.#answer(this.#asked, view);
    else if (this.#keyOf(view) !== this.#shown) this.again();
    this.tick();
    if (err) throw err;
  }

  /** Viết lại thẻ đang hiện theo nến mới nhất; còn đang chờ nến thì hiện lại dòng chờ. */
  again() {
    if (this.#asked.length) { this.#opts.chat.wait(this.#note); return; }
    const view = this.#ai?.look();
    if (!view || !ready(view)) return;
    this.#shown = this.#keyOf(view);
    this.#opts.chat.refresh(this.#snap(view));
  }

  /** Giá và giờ đếm ngược, mỗi giây một lần. */
  tick() {
    if (this.#asked.length) { if (++this.#waited === PATIENCE) this.#wait('Lâu hơn thường lệ, vẫn đang chờ nến từ Binance…'); return; }
    const view = this.#ai?.look(), row = view?.form ?? view?.rows.at(-1);
    if (!view || !row) return;
    const { px } = row, now = `${price(px[CLOSE], view.digits)} USDT`;
    this.#opts.chat.ticker(view.old !== null ? `Giá lúc ${since(view.old)}: ${now}`
      : `${now} · nến này ${pct((px[CLOSE] / px[OPEN] - 1) * 100)}${view.left === null ? '' : ` · đóng sau ${countdown(view.left / 1000)}`}`);
  }

  /** Thôi theo nến thật. Nến đã lấy vẫn giữ, hỏi lại đồng đó thì chỉ cần lấy phần mới. */
  stop() {
    if (!this.on) return;
    this.#line = null; this.#asked = []; this.#shown = '';
    this.#ai?.stop();
    this.#opts.chat.settle();
    this.#opts.onFollow();
  }

  /** Bỏ hẳn nến đang giữ. */
  clear() { this.stop(); this.#drop(); }

  destroy() { this.clear(); }
  [DISPOSE]() { this.destroy(); }

  #drop() { this.#ai?.destroy(); this.#ai = null; this.#stores = null; }

  /** @param {string} text */
  #wait(text) { this.#note = text; this.#opts.chat.wait(text); }

  /** @param {readonly string[]} questions @param {AiLiveView} view */
  #answer(questions, view) {
    const snap = this.#snap(view);
    this.#asked = [];
    this.#shown = this.#keyOf(view);
    for (const question of questions) this.#opts.chat.updateSnapshot(snap, { autoReply: true, question });
    this.tick();
  }

  /** @param {AiLiveView} v */
  #keyOf(v) { return `${v.asset}/${v.tf}/${v.old === null ? '' : 'cũ'}/${v.rows.at(-1)?.t}/${v.rows.at(-1)?.px}/${v.next}/${v.tally.total}`; }

  /** @param {AiLiveView} v @returns {ScanSnapshot} */
  #snap({ asset, tf, rows, next, old, have, bits, tally }) {
    const last = rows.slice(-SHOWN), names = Object.keys(this.#stores ?? {}), after = names[(names.indexOf(asset) + 1) % names.length] ?? asset;
    const more = [...BIT_FRAMES.filter(f => f !== tf).map(f => nameOf(asset, f)), nameOf(after, BIT_FRAMES.includes(tf) ? tf : HOME.tf)];
    return {
      candles: last.map(({ px }, x) => ({ x, o: px[OPEN], h: px[HIGH], l: px[LOW], c: px[CLOSE], guess: false })),
      span: [0, last.length - 1],
      live: { asset, tf, name: nameOf(asset, tf), at: since(next), old: old === null ? null : since(old), have, bits, tally, more },
    };
  }
}
