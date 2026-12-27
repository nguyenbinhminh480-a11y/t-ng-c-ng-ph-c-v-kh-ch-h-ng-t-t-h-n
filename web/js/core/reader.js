// Đọc nến từ ảnh chart. Đầu vào là ImageData, đầu ra là nến theo đơn vị điểm ảnh (giá = -y).
//
// San nền chuyển sắc (reader/flat.js) -> cắt bỏ trục giá (reader/mask.js) -> đoán các cặp màu nến (reader/color.js) -> tô nhãn điểm ảnh, bỏ vạch giá và cột khối lượng
// (reader/mask.js) -> tìm nhịp đều theo chiều ngang và nhận nến sơ bộ (reader/grid.js) -> giữ vài cách đọc hợp lý nhất -> học cách ảnh này
// vẽ nến (reader/paint.js) -> đo lại từng nến theo bằng chứng của cả cột điểm ảnh rồi nối cả dãy (reader/evidence.js, reader/fit.js).
// Tiền điện tử giao dịch 24/7 nên giá mở luôn sát giá đóng trước đó; nhờ vậy mà biết màu nào là tăng và nến nào đọc sai.
import { checkColorPair, chroma, colorPairs, hue, median, palette } from './reader/color.js';
import { fit } from './reader/fit.js';
import { flat } from './reader/flat.js';
import { extract, grids } from './reader/grid.js';
import { axis, candleBand, dropPriceLine, dropVolume, gather, label, spots } from './reader/mask.js';
import { guess, rising } from './reader/stick.js';

export class ReadError extends Error {}
const SHREDS = 20000; // cặp màu vỡ thành nhiều mảnh hơn thế thì không phải nến: ảnh chart nhiều hạt nhất từng đo có 6.729 mảnh, ảnh nhiễu có cả trăm nghìn và mất cả chục giây
const WORTH = 0.6; // cách đọc có điểm hợp lý thấp hơn chừng này phần của cách tốt nhất thì khỏi đo hẳn
const PITCHES = 5; // hỏi nhiều nhất chừng này nhịp
const BARE = 'Giá mở, đóng là đoán: phóng to chart rồi chụp lại'; // nến chỉ còn là vạch
/** @type {Record<'bad' | 'bg' | 'same', string>} */
const COLOR_ERR = {
  bad: 'Cặp màu nến không hợp lệ. Hãy tự chỉ lại màu thân nến tăng và nến giảm.',
  bg: 'Màu bạn chỉ quá giống màu nền ảnh. Hãy chạm đúng vào thân nến tăng và thân nến giảm.',
  same: 'Hai màu nến tăng và giảm đang giống nhau. Hãy chạm một nến tăng và một nến giảm khác màu.',
};

/** Vùng cần đọc, thành một mảng điểm ảnh liền. Từ đây mọi bước chỉ nói về điểm thứ i, không phải lo vùng cắt.
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} img @param {CropRect | null | undefined} crop @returns {ReaderView} */
function view(img, crop) {
  const x = Math.max(0, Math.round(crop?.x ?? 0)), y = Math.max(0, Math.round(crop?.y ?? 0));
  const w = Math.min(img.width - x, Math.round(crop?.w ?? img.width)), h = Math.min(img.height - y, Math.round(crop?.h ?? img.height));
  if (!(w >= 20 && h >= 20)) throw new ReadError('Vùng chọn quá nhỏ.');
  return { x, y, w, h, d: w === img.width && h === img.height ? img.data : cut(img.data, img.width, x, y, w, h) };
}
/** @param {Uint8ClampedArray} d @param {number} width @param {number} x @param {number} y @param {number} w @param {number} h @returns {Uint8ClampedArray} */
function cut(d, width, x, y, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) { const from = ((y + r) * width + x) * 4; out.set(d.subarray(from, from + w * 4), r * w * 4); }
  return out;
}

/** [y mở, y đóng] @param {{ k: 1 | 2, top: number, bottom: number }} c @param {1 | 2} up @returns {[number, number]} */
const edges = (c, up) => c.k === up ? [c.bottom, c.top] : [c.top, c.bottom];
/** Giá mở mỗi nến cách giá đóng nến trước bao xa, tính trung bình. @param {readonly Pick<GridCandle, 'k' | 'slot' | 'top' | 'bottom'>[]} cs @param {1 | 2} up @returns {number} */
function continuity(cs, up) {
  /** @type {number[]} */
  const e = [];
  for (let i = 1; i < cs.length; i++) {
    const cur = /** @type {typeof cs[number]} */ (cs[i]), prev = /** @type {typeof cs[number]} */ (cs[i - 1]);
    if (cur.slot === prev.slot + 1) e.push(Math.abs(edges(cur, up)[0] - edges(prev, up)[1]));
  }
  return e.length ? e.reduce((a, b) => a + Math.min(b, 60), 0) / e.length : 60;
}

/** Mọi cách đọc ảnh theo một cách hiểu màu nến, kèm điểm hợp lý. Cách nào chắc chắn không tới điểm least thì bỏ ngay khi biết.
 * @param {MaskState} m @param {ReaderView} v @param {RgbTuple} bg @param {PairGuess} guess @param {readonly RgbTuple[]} vivid @param {number} least
 * @yields {ReadingCandidate}
 * @returns {Generator<ReadingCandidate>} */
function* readings(m, v, bg, { pair, edges: rims, shared }, vivid, least) {
  /** điểm cao nhất có thể có với chừng này nến và chừng này điểm mang màu nến; nhích lên một chút để sai số làm tròn không bỏ nhầm @param {number} n @param {number} mass */
  const most = (n, mass) => m.purity ** 2 * Math.min(1, n / 12) * Math.sqrt(n * (mass + 1)) * (1 + 1e-9);
  m.shared = shared; if (!label(m, v.d, bg, pair, vivid, rims, all => most(v.w / 2.4 + 2, all) >= least)) return; // hai nến cách nhau ít nhất 2,5 cột
  dropPriceLine(m); gather(m);
  if (!m.blobs || m.blobs.length > SHREDS) return;
  let band = candleBand(m);
  if (band && dropVolume(m, band)) { gather(m); band = candleBand(m); }
  if (!band || !m.blobs) return;
  const activeBand = band;
  const parts = m.blobs.filter(b => b.y0 >= activeBand.y0 && b.y1 <= activeBand.y1 && b.n >= 3), mass = parts.reduce((a, b) => a + b.n, 0);
  for (const grid of grids(m, parts)) {
    if (most((v.w - grid.bw) / grid.p + 2, mass) < least) continue;
    const cs = extract(m, activeBand, grid); if (!cs || !cs.length) continue;
    const firstC = /** @type {GridCandle} */ (cs[0]), lastC = /** @type {GridCandle} */ (cs[cs.length - 1]);
    const fill = cs.length / (lastC.slot - firstC.slot + 1), e1 = continuity(cs, 1), e2 = continuity(cs, 2);
    const range = cs.reduce((a, c) => a + c.low - c.high, 0) / cs.length, smooth = Math.exp(-3 * Math.max(0, Math.min(e1, e2) - 0.5) / Math.max(3, range));
    const both = Math.min(cs.filter(c => c.k === 1).length, cs.filter(c => c.k === 2).length) / cs.length;
    const area = cs.reduce((a, c) => a + (c.R - c.L + 1) * (c.bottom - c.top) + (c.low - c.high), 0), cover = Math.min(1, 1.6 * area / (mass + 1));
    const quality = cover * m.purity ** 2 * fill * smooth * Math.min(1, 0.4 + both * 3) * Math.min(1, cs.length / 12) * Math.sqrt(cs.length * (mass + 1));
    yield { quality, rank: quality * smooth ** 2, cover, fill, smooth, cs, grid, band: activeBand, pair, edges: rims, shared, up: e1 <= e2 ? 1 : 2, sureUp: Math.abs(e1 - e2) > 1, drop: m.drop };
  }
}

/** Giá mở, giá đóng không cho biết màu nào là tăng (nến gần như phẳng): theo thói quen xanh tăng, đỏ giảm.
 * @param {Pick<ReadingCandidate, 'pair' | 'up'>} reading @returns {1 | 2} */
function habit({ pair, up }) {
  const red = pair.map(c => { const h = hue(c); return chroma(c) > 45 && (h < 45 || h > 315); });
  return red[0] === red[1] ? up : red[0] ? 2 : 1;
}

/** Gần hết nến, hay gần hết nến của một màu, cùng đứng trên một hàng mà cây nào cao một kiểu: đó là cột của ô khối lượng. Chart đi ngang cũng chung một hàng, nhưng nến thấp như nhau.
 * @param {readonly FittedCandle[]} cs */
function columns(cs) {
  return [cs, cs.filter(c => c.k === 1), cs.filter(c => c.k === 2)].some(some => {
    const n = some.length, foot = median(some.map(c => c.low)), tall = some.map(c => c.low - c.high).sort((a, b) => a - b);
    return n >= 4 && some.filter(c => Math.abs(c.low - foot) < 2).length > n * 0.8 && /** @type {number} */ (tall[(3 * n) >> 2]) - /** @type {number} */ (tall[n >> 2]) > 6;
  });
}
/** Những "nến" này là lát cắt của vài nến rất rộng: quá nửa giống hệt nến đứng ngay trước, cả màu lẫn hai mép thân. @param {readonly FittedCandle[]} cs @param {number} bw */
const slices = (cs, bw) => cs.filter((c, i) => { const p = cs[i - 1]; return p && p.k === c.k && c.bottom - c.top > bw && Math.abs(c.top - p.top) < 2 && Math.abs(c.bottom - p.bottom) < 2; }).length > (cs.length - 1) / 2;

/** colors (tuỳ chọn): [[r,g,b],[r,g,b]] do người dùng chỉ, màu tăng trước.
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} img @param {CropRect | null} [crop] @param {ColorPair | null} [colors] @returns {ReadChartResult} */
export function readChart(img, crop, colors) {
  let v = flat(view(img, crop));
  const firstPal = palette(v)[0];
  if (!firstPal) throw new ReadError('Ảnh này không giống ảnh chụp màn hình chart: không có nền một màu. Hãy khoanh sát phần nến, hoặc chọn ảnh khác.');
  const right = axis(v, firstPal.c);
  if (right < 20) throw new ReadError('Vùng chọn quá nhỏ.');
  if (right < v.w) v = { ...v, w: right, d: cut(v.d, v.w, 0, 0, right, v.h) };
  const pal = palette(v), mainBg = pal[0];
  if (!mainBg || mainBg.n < 0.25 * v.w * v.h) throw new ReadError('Ảnh này không giống ảnh chụp màn hình chart: không có nền một màu. Hãy khoanh sát phần nến, hoặc chọn ảnh khác.'); // ảnh chart thật: nền chiếm ít nhất 77%
  const m = spots(v, mainBg.c), found = colorPairs(pal, v.d, m), { bg, vivid } = found;
  if (colors != null) {
    const why = checkColorPair(colors, bg);
    if (why) throw new ReadError(COLOR_ERR[why]);
  }
  /** @type {PairGuess[]} */
  const tries = colors != null ? [{ pair: colors, edges: [null, null], shared: false }] : found.pairs;
  if (!tries.length) throw new ReadError('Không thấy hai màu nến trong ảnh. Hãy khoanh sát phần nến, hoặc tự chỉ màu nến.');
  /** @type {ReadingCandidate[]} */ const all = []; let top = 0;
  for (const cand of tries) for (const r of readings(m, v, bg, cand, vivid, top * WORTH)) { all.push(r); top = Math.max(top, r.rank); }
  const first = all.sort((a, b) => b.rank - a.rank)[0];
  /** @param {ReadingCandidate} r @param {number} least số nến ít nhất */
  const sound = (r, least) => r.cs.length >= least && r.fill >= 0.6 && r.smooth >= 0.15 && r.cover >= 0.3;
  // Cùng một nhịp mà khác cặp màu (đường MA hay cột khối lượng cũng có màu): đo hẳn từng cách, cách nào giải thích được nhiều mực nhất là đúng.
  // Thêm một màu thì lúc nào cũng giải thích thêm được chút ít, nên mỗi màu phải trả giá: thua sát nút mà ít màu hơn thì vẫn được chọn.
  /** @param {ReadingCandidate} lead cách đọc tốt nhất ở nhịp này @param {number} least @returns {Measured | null} */
  const measure = (lead, least) => {
    const same = all.filter(r => r.quality >= lead.quality * WORTH && Math.abs(r.grid.p / lead.grid.p - 1) < 0.01 && sound(r, least));
    /** @type {Measured | null} */ let best = null;
    for (const r of same) {
      if (same.find(x => x.pair === r.pair) !== r) continue;
      if (colors) r.up = 1; else if (!r.sureUp) r.up = habit(r);
      let got = fit(v, found, r); const other = r.up === 1 ? 2 : 1;
      // Bản đọc thô còn sai vài nến nên có khi hiểu ngược màu tăng, màu giảm. Đo kỹ rồi thì hỏi lại: hiểu theo chiều nào thì nến nối liền nhau hơn.
      if (!colors && !got.bare && continuity(got.cs, other) < continuity(got.cs, r.up) - 1) { r.up = other; got = fit(v, found, r); }
      const { cs, bare } = got; if (columns(cs) || slices(cs, r.grid.bw)) continue;
      const tints = new Set([...r.pair, ...r.edges ?? []].map(String)).size, sum = cs.reduce((s, c) => s + c.score, 0) * (1 - 0.025 * tints);
      if (!best || sum > best.sum) best = { r, cs, bare, sum, clear: cs.filter(c => c.sure).length / cs.length };
    }
    return best;
  };
  let best = first && sound(first, 5) ? measure(first, 5) : null;
  // Không ra nến nào, hay quá nhiều nến không rõ: có thể đã lấy nhầm chữ hay lát cắt của một nến rất rộng làm nhịp. Hỏi thêm vài nhịp khác, chỉ nhận cách đọc
  // mà gần như nến nào cũng rõ. Ảnh cắt sát chỉ còn bốn nến cũng được nhận ở đây.
  if (!best || best.clear < 0.6) {
    const tried = best && first ? [first.grid.p] : [];
    for (const r of all) {
      if (r.rank < 5 || tried.length >= PITCHES) break;
      if (!sound(r, 3) || tried.some(p => Math.abs(r.grid.p / p - 1) < 0.01)) continue;
      tried.push(r.grid.p);
      const other = measure(r, 3);
      if (other && other.cs.length >= 4 && other.clear >= 0.8 && other.sum > (best?.sum ?? 0) / 2) { best = other; break; }
    }
  }
  if (!best || best.cs.length < 3 || best.clear < 0.1) throw new ReadError('Không đọc được dãy nến đều nhau. Hãy khoanh sát phần nến, dùng ảnh rõ hơn, hoặc tự chỉ màu nến.');
  const { r: picked, bare } = best, { pair, grid } = picked; let { cs } = best;
  if (bare) { if (!colors) picked.up = rising(cs); cs = guess(cs, picked.up); }
  const candles = cs.map(c => { const [open, close] = edges(c, picked.up); return { x: c.x + v.x, o: -open - v.y, h: -c.high - v.y, l: -c.low - v.y, c: -close - v.y, guess: !c.sure, score: c.score }; });
  return { candles, pitch: grid.p, width: grid.bw, colors: { bg, up: /** @type {RgbTuple} */ (pair[picked.up - 1]), down: /** @type {RgbTuple} */ (pair[2 - picked.up]) }, warnings: bare ? [BARE] : [] };
}
